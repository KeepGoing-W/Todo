package uts.sdk.modules.todoSqlite

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

class NotesStore private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "todo.db", null, 6) {

    companion object {
        private var instance: NotesStore? = null

        // 从应用上下文初始化单例，避免持有页面上下文。
        @JvmStatic
        @Synchronized
        fun get(context: Context): NotesStore =
            instance ?: NotesStore(context).also { instance = it }
    }

    // 周、月待办复用待办类型和日期，保留原有表约束。
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE notes (
                id TEXT PRIMARY KEY NOT NULL, /* 本地唯一标识 */
                title TEXT NOT NULL, /* 可选标题 */
                content TEXT NOT NULL, /* 纯文本原文 */
                kind TEXT NOT NULL, /* 普通笔记、待办或长期计划 */
                todo_date TEXT, /* 日待办日期、周一或月初 */
                deadline INTEGER, /* 计划截止时间，毫秒 */
                priority INTEGER NOT NULL CHECK(priority BETWEEN 0 AND 3), /* 无、低、中、高 */
                completed_at INTEGER, /* 完成时间，未完成为空 */
                created_at INTEGER NOT NULL, /* 创建时间 */
                updated_at INTEGER NOT NULL, /* 最后修改时间 */
                folder_id TEXT, /* 所属文件夹，未归类为空 */
                CHECK ((kind='note' AND todo_date IS NULL AND deadline IS NULL AND completed_at IS NULL)
                    OR (kind='todo' AND todo_date IS NOT NULL AND deadline IS NULL)
                    OR (kind='plan' AND todo_date IS NULL AND deadline IS NOT NULL))
            )
            """.trimIndent()
        )
        createFolders(db)
        addWeeklyFlag(db)
        addMonthlyFlag(db)
        addPin(db)
    }

    // 增量升级，旧记录的日期、安排类型和完成状态保持不变。
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) createFolders(db)
        if (oldVersion < 3) db.execSQL("ALTER TABLE notes ADD COLUMN folder_id TEXT")
        if (oldVersion < 4) addWeeklyFlag(db)
        if (oldVersion < 5) addMonthlyFlag(db)
        if (oldVersion < 6) addPin(db)
    }

    // 历史笔记默认未置顶。
    private fun addPin(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE notes ADD COLUMN pinned_at INTEGER /* 置顶时间，毫秒，未置顶为空 */")
    }

    private fun addWeeklyFlag(db: SQLiteDatabase) {
        db.execSQL(
            """ALTER TABLE notes ADD COLUMN is_weekly INTEGER NOT NULL DEFAULT 0 /* 是否按周安排 */
                CHECK (is_weekly=0 OR (is_weekly=1 AND kind='todo' AND strftime('%w', todo_date) IS '1'))"""
        )
    }

    // 月待办只保存月初，不能同时标记为周待办。
    private fun addMonthlyFlag(db: SQLiteDatabase) {
        db.execSQL(
            """ALTER TABLE notes ADD COLUMN is_monthly INTEGER NOT NULL DEFAULT 0 /* 是否按月安排 */
                CHECK (is_monthly=0 OR (is_monthly=1 AND is_weekly=0 AND kind='todo' AND strftime('%d', todo_date) IS '01'))"""
        )
    }

    private fun createFolders(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE folders (
                id TEXT PRIMARY KEY NOT NULL, /* 本地唯一标识 */
                name TEXT NOT NULL, /* 文件夹名称 */
                created_at INTEGER NOT NULL /* 创建时间 */
            )
            """.trimIndent()
        )
    }

    // 仅允许固定操作，失败时由编辑器保留输入并提示重试。
    @Synchronized
    fun access(action: String, value: String): String = try {
        when (action) {
            "list" -> readNotes(readableDatabase)
            "index" -> readNotes(readableDatabase, arrayOf(
                "id", "kind", "todo_date", "deadline", "priority", "completed_at",
                "created_at", "updated_at", "folder_id", "pinned_at", "is_weekly", "is_monthly"
            ))
            "page" -> {
                val ids = JSONArray(value)
                require(ids.length() in 1..100)
                val args = Array(ids.length()) { ids.getString(it) }
                val marks = args.joinToString(",") { "?" }
                readNotes(readableDatabase, null, "id IN ($marks)", args)
            }
            "folders" -> readFolders(readableDatabase).toString()
            "save" -> {
                save(writableDatabase, JSONObject(value))
                "ok"
            }
            "saveFolder" -> {
                saveFolder(writableDatabase, JSONObject(value))
                "ok"
            }
            "deleteFolder" -> {
                deleteFolder(writableDatabase, value)
                "ok"
            }
            "delete" -> {
                writableDatabase.delete("notes", "id=?", arrayOf(value))
                "ok"
            }
            "deleteNotes" -> {
                batchNotes(writableDatabase, JSONArray(value), null)
                "ok"
            }
            "pinNotes" -> {
                val item = JSONObject(value)
                val row = ContentValues()
                if (item.getBoolean("pin")) row.put("pinned_at", System.currentTimeMillis())
                else row.putNull("pinned_at")
                batchNotes(writableDatabase, item.getJSONArray("ids"), row)
                "ok"
            }
            "moveNotes" -> {
                val item = JSONObject(value)
                moveNotes(writableDatabase, item.getJSONArray("ids"), item.getString("folder_id"))
                "ok"
            }
            else -> "error"
        }
    } catch (_: Exception) {
        "error"
    }

    // 按 SQLite 列类型输出 JSON，保留空值和毫秒时间戳。
    private fun readNotes(
        db: SQLiteDatabase, columns: Array<String>? = null,
        selection: String? = null, args: Array<String>? = null
    ): String {
        val rows = JSONArray()
        eachNote(db, columns, selection, args) { rows.put(it) }
        return rows.toString()
    }

    // 备份逐条输出，与页面读取共用周、月待办的转换规则。
    internal fun eachNote(
        db: SQLiteDatabase, columns: Array<String>? = null,
        selection: String? = null, args: Array<String>? = null, consume: (JSONObject) -> Unit
    ) {
        db.query("notes", columns, selection, args, null, null, null).use { cursor ->
            while (cursor.moveToNext()) {
                val row = JSONObject()
                for (i in 0 until cursor.columnCount) {
                    val value: Any = when (cursor.getType(i)) {
                        Cursor.FIELD_TYPE_NULL -> JSONObject.NULL
                        Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i)
                        else -> cursor.getString(i)
                    }
                    row.put(cursor.getColumnName(i), value)
                }
                // 页面只使用一种安排类型，避免切换类型时遗留周标记。
                if (row.remove("is_weekly") == 1L) row.put("kind", "week")
                if (row.remove("is_monthly") == 1L) row.put("kind", "month")
                consume(row)
            }
        }
    }

    internal fun readFolders(db: SQLiteDatabase): JSONArray {
        val rows = JSONArray()
        db.query("folders", arrayOf("id", "name", "created_at"), null, null, null, null, "created_at ASC").use { cursor ->
            while (cursor.moveToNext()) {
                val row = JSONObject()
                row.put("id", cursor.getString(0))
                row.put("name", cursor.getString(1))
                row.put("created_at", cursor.getLong(2))
                rows.put(row)
            }
        }
        return rows
    }

    internal fun saveFolder(db: SQLiteDatabase, item: JSONObject) {
        val row = ContentValues()
        row.put("id", item.getString("id"))
        row.put("name", item.getString("name"))
        row.put("created_at", item.getLong("created_at"))
        db.replaceOrThrow("folders", null, row)
    }

    private fun deleteFolder(db: SQLiteDatabase, id: String) {
        db.beginTransaction()
        try {
            val row = ContentValues()
            row.putNull("folder_id")
            db.update("notes", row, "folder_id=?", arrayOf(id))
            db.delete("folders", "id=?", arrayOf(id))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    // 全选可能超过 SQLite 参数上限，分批绑定，同一事务内统一提交。
    private fun batchNotes(db: SQLiteDatabase, ids: JSONArray, row: ContentValues?) {
        db.beginTransaction()
        try {
            for (start in 0 until ids.length() step 500) {
                val args = Array(minOf(500, ids.length() - start)) { ids.getString(start + it) }
                val where = "id IN (" + args.joinToString(",") { "?" } + ")"
                if (row == null) db.delete("notes", where, args)
                else db.update("notes", row, where, args)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun moveNotes(db: SQLiteDatabase, ids: JSONArray, folderId: String) {
        if (ids.length() == 0) return
        val exists = db.query("folders", arrayOf("id"), "id=?", arrayOf(folderId), null, null, null).use {
            it.moveToFirst()
        }
        if (!exists) throw IllegalArgumentException("文件夹不存在")
        val row = ContentValues()
        row.put("folder_id", folderId)
        batchNotes(db, ids, row)
    }

    // 按字段白名单绑定参数，切换安排时允许清空日期和完成时间。
    internal fun save(db: SQLiteDatabase, item: JSONObject) {
        val row = ContentValues()
        val kind = item.getString("kind")
        row.put("kind", if (kind == "week" || kind == "month") "todo" else kind)
        row.put("is_weekly", if (kind == "week") 1 else 0)
        row.put("is_monthly", if (kind == "month") 1 else 0)
        for (field in arrayOf("id", "title", "content", "todo_date", "folder_id")) {
            if (item.isNull(field)) row.putNull(field) else row.put(field, item.getString(field))
        }
        for (field in arrayOf("priority", "completed_at", "created_at", "updated_at", "deadline", "pinned_at")) {
            if (item.isNull(field)) row.putNull(field) else row.put(field, item.getLong(field))
        }
        db.replaceOrThrow("notes", null, row)
    }
}
