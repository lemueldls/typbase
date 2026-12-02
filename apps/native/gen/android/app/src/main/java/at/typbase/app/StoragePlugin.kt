package at.typbase.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.Settings
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.IOException
import java.util.Locale

@InvokeArg
class SaveFileArgs {
    var path: String? = null
    var name: String? = null
}

/**
 * Android folder picker and save dialog for custom storage roots.
 */
@TauriPlugin
class StoragePlugin(private val activity: Activity) : Plugin(activity) {
    private var pendingSave: File? = null

    @Command
    fun pickDirectory(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            invoke.reject("Custom folders need Android 11 or newer.")
            return
        }
        if (!Environment.isExternalStorageManager()) {
            requestAllFilesAccess(invoke)
            return
        }
        openDirectoryPicker(invoke)
    }

    @ActivityCallback
    fun allFilesAccessResult(invoke: Invoke, result: ActivityResult) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !Environment.isExternalStorageManager()) {
            invoke.reject("Typbase needs all files access to use a folder outside its own storage.")
            return
        }
        openDirectoryPicker(invoke)
    }

    @ActivityCallback
    fun directoryResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve()
            return
        }

        val uri = result.data?.data
        val path = uri?.let(::externalStoragePath)
        if (path == null) {
            invoke.reject("Choose a folder under Internal storage or an SD card.")
            return
        }

        val target = JSObject()
        target.put("path", path)
        invoke.resolve(target)
    }

    @Command
    fun saveFile(invoke: Invoke) {
        val args = invoke.parseArgs(SaveFileArgs::class.java)
        val source = args.path?.let(::File)
        if (source == null || !source.isFile) {
            invoke.reject("The export file is missing.")
            return
        }
        if (pendingSave != null) {
            invoke.reject("Another save is already in progress.")
            return
        }

        val name = args.name?.takeIf { it.isNotBlank() } ?: source.name
        pendingSave = source

        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeTypeFor(name))
            .putExtra(Intent.EXTRA_TITLE, name)
        try {
            startActivityForResult(invoke, intent, "saveFileResult")
        } catch (_: ActivityNotFoundException) {
            pendingSave = null
            invoke.reject("This device has no save dialog.")
        }
    }

    @ActivityCallback
    fun saveFileResult(invoke: Invoke, result: ActivityResult) {
        val source = pendingSave
        pendingSave = null
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve()
            return
        }

        val uri = result.data?.data
        if (uri == null || source == null) {
            invoke.reject("The save dialog returned no file.")
            return
        }

        try {
            val output = activity.contentResolver.openOutputStream(uri, "wt")
                ?: throw IOException("The selected location cannot be written.")
            output.use { destination ->
                source.inputStream().use { origin -> origin.copyTo(destination) }
            }

            val saved = JSObject()
            saved.put("path", uri.toString())
            invoke.resolve(saved)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not write the export file.")
        }
    }

    private fun requestAllFilesAccess(invoke: Invoke) {
        val appSettings = Intent(
            Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.parse("package:${activity.packageName}"),
        )
        try {
            startActivityForResult(invoke, appSettings, "allFilesAccessResult")
            return
        } catch (_: ActivityNotFoundException) {
            // Some devices only expose the full list of apps.
        }

        val listSettings = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
        try {
            startActivityForResult(invoke, listSettings, "allFilesAccessResult")
        } catch (_: ActivityNotFoundException) {
            invoke.reject("This device does not offer all files access.")
        }
    }

    private fun openDirectoryPicker(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
        )
        try {
            startActivityForResult(invoke, intent, "directoryResult")
        } catch (_: ActivityNotFoundException) {
            invoke.reject("This device has no folder picker.")
        }
    }

    private fun externalStoragePath(uri: Uri): String? {
        val documentId = try {
            DocumentsContract.getTreeDocumentId(uri)
        } catch (_: Exception) {
            return null
        }

        if (uri.authority == DOWNLOADS_AUTHORITY) {
            if (!documentId.startsWith("raw:")) return null
            return documentId.removePrefix("raw:").takeIf { it.isNotEmpty() }
        }
        if (uri.authority != EXTERNAL_STORAGE_AUTHORITY) return null

        val separator = documentId.indexOf(':')
        if (separator <= 0) return null
        val volume = documentId.substring(0, separator)
        val relative = documentId.substring(separator + 1)
        val root = volumeDirectory(volume) ?: return null
        val target = if (relative.isEmpty()) root else File(root, relative)

        return target.absolutePath
    }

    private fun volumeDirectory(volume: String): File? {
        if (volume.equals("primary", ignoreCase = true)) {
            return Environment.getExternalStorageDirectory()
        }

        val manager = activity.getSystemService(Context.STORAGE_SERVICE) as? StorageManager
        if (manager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            for (storage in manager.storageVolumes) {
                if (!storage.uuid.equals(volume, ignoreCase = true)) continue
                val directory = storage.directory ?: continue
                if (directory.isDirectory) return directory
            }
        }

        val fallback = File("/storage/$volume")
        return if (fallback.isDirectory) fallback else null
    }

    private fun mimeTypeFor(name: String): String {
        val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
        if (extension.isEmpty()) return "application/octet-stream"

        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"
    }

    companion object {
        private const val EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents"
        private const val DOWNLOADS_AUTHORITY = "com.android.providers.downloads.documents"
    }
}
