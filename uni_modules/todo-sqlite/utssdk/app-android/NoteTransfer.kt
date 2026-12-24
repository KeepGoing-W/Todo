package uts.sdk.modules.todoSqlite

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import io.dcloud.uts.UTSAndroid
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

// 通过系统文档选择器取得单个文件的临时授权。
object NoteTransfer {
    private const val REQUEST = 0x54D0
    private val main = Handler(Looper.getMainLooper())
    private var busy = false

    @JvmStatic
    fun start(importing: Boolean, settings: String, done: (String) -> Unit) {
        main.post {
            val activity = UTSAndroid.getUniActivity()
            if (activity == null || busy) {
                done("unavailable")
                return@post
            }
            busy = true
            val context = activity.applicationContext
            val intent = Intent(if (importing) Intent.ACTION_OPEN_DOCUMENT else Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/zip")
            if (importing) {
                intent.putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(
                    "application/zip", "application/x-zip-compressed", "application/octet-stream"
                ))
            } else {
                val date = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
                intent.putExtra(Intent.EXTRA_TITLE, "ToDo-$date.zip")
            }

            fun finish(result: String) {
                busy = false
                done(result)
            }

            // 等活动结果分发完再移除本次监听，避免影响其他插件。
            lateinit var listener: (Int, Int, Intent?) -> Unit
            listener = { request, result, data ->
                if (request == REQUEST) main.post {
                    UTSAndroid.offAppActivityResult(listener)
                    val uri = data?.data
                    if (result != Activity.RESULT_OK) finish("cancel")
                    else if (uri == null || uri.scheme != "content") finish("unavailable")
                    else thread(name = "todo-backup") {
                        val response = try {
                            val backup = NoteBackup(NotesStore.get(context))
                            val resolver = context.contentResolver
                            if (importing) {
                                val input = checkNotNull(resolver.openInputStream(uri))
                                input.use { backup.restore(it, JSONObject(settings)) }
                            } else {
                                val output = checkNotNull(resolver.openOutputStream(uri, "wt"))
                                output.use { backup.export(it, JSONObject(settings)) }
                            }
                        } catch (_: BackupLimitException) {
                            "limit"
                        } catch (_: Exception) {
                            "error"
                        }
                        main.post { finish(response) }
                    }
                }
            }
            try {
                UTSAndroid.onAppActivityResult(listener)
                activity.startActivityForResult(intent, REQUEST)
            } catch (_: Exception) {
                UTSAndroid.offAppActivityResult(listener)
                finish("unavailable")
            }
        }
    }
}
