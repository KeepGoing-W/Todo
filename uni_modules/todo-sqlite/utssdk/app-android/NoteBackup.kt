package uts.sdk.modules.todoSqlite

import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

internal class BackupLimitException : IOException()

internal class NoteBackup(private val store: NotesStore) {
    private val format = "ToDo/1"
    private val entry = "todo.jsonl"
    private val idPattern = Regex("[a-zA-Z0-9_-]{1,128}")
    private val datePattern = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    private val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }

    // 首行保存格式、布局、文件夹与记录数，之后每行一条完整笔记。
    fun export(output: OutputStream, settings: JSONObject): String {
        val db = store.readableDatabase
        val count = DatabaseUtils.queryNumEntries(db, "notes")
        val header = JSONObject().put("format", format).put("layout", settings.getJSONObject("layout"))
            .put("folders", store.readFolders(db)).put("count", count)
        ZipOutputStream(output.buffered()).use { zip ->
            zip.putNextEntry(ZipEntry(entry))
            var total = 0L
            fun write(row: JSONObject) {
                val bytes = row.toString().toByteArray()
                total += bytes.size + 1
                checkSize(total, bytes.size)
                zip.write(bytes)
                zip.write(10)
            }
            write(header)
            var written = 0L
            store.eachNote(db) { write(it); written++ }
            check(written == count)
            zip.closeEntry()
        }
        return JSONObject().put("count", count).toString()
    }

    // 只读取固定条目，不把压缩包里的路径写到文件系统。读到结尾验证 CRC 后再提交。
    fun restore(input: InputStream, settings: JSONObject): String {
        val db = store.writableDatabase
        db.beginTransaction()
        try {
            val result = ZipInputStream(input.buffered()).use { zip ->
                require(zip.nextEntry?.name == entry)
                val summary = importRows(db, zip.buffered(), settings)
                require(zip.nextEntry == null)
                summary.toString()
            }
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    // 导出与导入使用相同的解压大小和单行上限，避免异常压缩包耗尽内存。
    private fun checkSize(total: Long, line: Int) {
        if (total > 256L * 1024 * 1024 || line > 8 * 1024 * 1024) throw BackupLimitException()
    }

    private fun importRows(db: SQLiteDatabase, input: InputStream, settings: JSONObject): JSONObject {
        var total = 0L
        val line = ByteArrayOutputStream()
        fun read(): JSONObject {
            line.reset()
            while (true) {
                val b = input.read()
                require(b >= 0)
                checkSize(++total, line.size())
                if (b == 10) break
                line.write(b)
            }
            return try {
                JSONObject(line.toString("UTF-8"))
            } catch (_: StackOverflowError) {
                throw IOException("备份嵌套层次异常")
            }
        }

        val header = read()
        require(header.get("format") == format)
        val count = header.get("count") as Int
        require(count >= 0)
        val layout = header.getJSONObject("layout")
        val folders = header.getJSONArray("folders")
        val local = store.readFolders(db)
        val restoreLayout = local.length() == 0 && settings.getBoolean("restoreLayout")
        val current = settings.getJSONObject("layout").getJSONObject("names")
        val names = layout.getJSONObject("names")
        val reserved = mutableSetOf<String>()
        val originalNames = mutableSetOf<String>()
        val expected = current.keys().asSequence().map { "type-$it" }.toMutableSet()
        require(names.length() == current.length() && names.get("all") == current.get("all"))
        for (type in current.keys()) {
            val name = names.get(type) as String
            require(name.isNotBlank() && originalNames.add(name))
            reserved.add(if (restoreLayout) name else current.getString(type))
        }
        val folderIds = mergeFolders(db, local, folders, reserved)
        folderIds.keys.forEach { expected.add("folder-$it") }
        val order = layout.getJSONArray("order")
        for (i in 0 until order.length()) require(expected.remove(order.get(i) as String))
        require(expected.isEmpty())

        val existing = mutableSetOf<String>()
        db.query("notes", arrayOf("id"), null, null, null, null, null).use { cursor ->
            while (cursor.moveToNext()) existing.add(cursor.getString(0))
        }
        var added = 0
        val seen = mutableSetOf<String>()
        repeat(count) {
            val note = read()
            val id = validate(note)
            require(seen.add(id))
            val folder = note.get("folder_id")
            if (folder !== JSONObject.NULL) note.put("folder_id", folderIds.getValue(folder as String))
            if (id !in existing) {
                store.save(db, note)
                added++
            }
        }
        require(input.read() == -1)
        val result = JSONObject().put("count", added).put("skipped", count - added)
            .put("folders", DatabaseUtils.queryNumEntries(db, "folders") - local.length())
        if (restoreLayout) result.put("layout", layout)
        return result
    }

    // 优先匹配原 ID，再复用同名文件夹。与本机分类重名时为新文件夹加后缀。
    private fun mergeFolders(db: SQLiteDatabase, local: JSONArray, folders: JSONArray,
                             reserved: Set<String>): Map<String, String> {
        val ids = mutableSetOf<String>()
        val byName = mutableMapOf<String, String>()
        for (i in 0 until local.length()) {
            val folder = local.getJSONObject(i)
            val id = folder.getString("id")
            ids.add(id)
            byName[folder.getString("name")] = id
        }
        val mapping = mutableMapOf<String, String>()
        for (i in 0 until folders.length()) {
            val folder = folders.getJSONObject(i)
            val id = folder.get("id") as String
            val name = folder.get("name") as String
            require(idPattern.matches(id) && id !in mapping && name.isNotBlank())
            requireTime(folder, "created_at")
            val match = if (id in ids) id else byName[name]
            if (match != null) {
                mapping[id] = match
                continue
            }
            var label = name
            var suffix = 1
            while (label in reserved || label in byName) label = "$name (导入${suffix++})"
            store.saveFolder(db, folder.put("name", label))
            byName[label] = id
            mapping[id] = id
        }
        return mapping
    }

    private fun requireTime(row: JSONObject, field: String, nullable: Boolean = false) {
        val value = row.get(field)
        if (nullable && value === JSONObject.NULL) return
        require(value is Long || value is Int)
        require(row.getLong(field) in -8640000000000000L..8640000000000000L)
    }

    // 防止把异常字段传到页面。周一、月初及各类型的互斥约束由 SQLite 再校验。
    private fun validate(note: JSONObject): String {
        val id = note.get("id") as String
        require(idPattern.matches(id) && note.get("title") is String && note.get("content") is String)
        require((note.get("priority") as Int) in 0..3)
        requireTime(note, "created_at")
        requireTime(note, "updated_at")
        requireTime(note, "completed_at", true)
        requireTime(note, "pinned_at", true)
        requireTime(note, "deadline", true)
        val day = note.get("todo_date")
        when (note.get("kind")) {
            "todo", "week", "month" -> require(day is String && datePattern.matches(day) && date.parse(day) != null)
            "note", "plan" -> require(day === JSONObject.NULL)
            else -> error("未知笔记类型")
        }
        return id
    }
}
