package app.onda.music;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Downloads an APK privately, verifies its digest/package/version/signature, then opens Android's installer. */
final class AndroidUpdateManager {
    private static final long MAX_APK_BYTES = 200L * 1024L * 1024L;
    private static final String APK_MIME = "application/vnd.android.package-archive";

    interface ProgressListener { void onProgress(long downloadedBytes, long totalBytes); }
    static final class DownloadResult {
        final File file;
        final boolean alreadyDownloaded;
        DownloadResult(File file, boolean alreadyDownloaded) { this.file = file; this.alreadyDownloaded = alreadyDownloaded; }
    }

    private AndroidUpdateManager() {}

    static DownloadResult download(Context context, String rawUrl, int versionCode, String versionName, String expectedSha256, ProgressListener progress) throws Exception {
        validateMetadata(versionCode, versionName, expectedSha256);
        String url = validateHttpsUrl(rawUrl);
        File directory = new File(context.getFilesDir(), "updates");
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("No hay espacio para guardar la actualización.");
        File target = new File(directory, "onda-update-" + versionCode + ".apk");
        File partial = new File(directory, "onda-update-" + versionCode + ".part.apk");

        if (target.isFile()) {
            try {
                verifyApk(context, target, versionCode, versionName, expectedSha256);
                return new DownloadResult(target, true);
            } catch (Exception invalidOldFile) {
                // A truncated/stale file is never offered to Android's installer.
                if (!target.delete()) throw new IOException("No se pudo reemplazar una descarga incompleta.");
            }
        }
        if (partial.exists() && !partial.delete()) throw new IOException("No se pudo reiniciar la descarga de actualización.");

        HttpURLConnection connection = openFollowingHttpsRedirects(url);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("El servidor del APK respondió HTTP " + status + ".");
            String contentType = connection.getContentType();
            if (contentType != null && (contentType.toLowerCase(Locale.ROOT).startsWith("text/html") || contentType.toLowerCase(Locale.ROOT).contains("json"))) {
                throw new IOException("El enlace no entregó un archivo APK.");
            }
            long total = connection.getContentLengthLong();
            if (total > MAX_APK_BYTES) throw new IOException("El APK supera el límite de tamaño permitido.");
            if (total == 0) throw new IOException("El servidor entregó un archivo vacío.");

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloaded = 0;
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial)) {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    downloaded += count;
                    if (downloaded > MAX_APK_BYTES || (total > 0 && downloaded > total)) throw new IOException("El tamaño descargado no coincide con el esperado.");
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                    if (progress != null) progress.onProgress(downloaded, total);
                }
                output.flush();
                output.getFD().sync();
            }
            if (downloaded <= 0 || (total > 0 && downloaded != total)) throw new IOException("La descarga del APK quedó incompleta.");
            String actualSha256 = hex(digest.digest());
            if (!actualSha256.equalsIgnoreCase(expectedSha256)) throw new IOException("La verificación SHA-256 del APK no coincide.");
            verifyApk(context, partial, versionCode, versionName, expectedSha256);
            if (!partial.renameTo(target)) throw new IOException("No se pudo guardar el APK verificado.");
            return new DownloadResult(target, false);
        } catch (Exception error) {
            partial.delete();
            throw error;
        } finally {
            connection.disconnect();
        }
    }

    /**
     * Android 12+ instala sin preguntar cuando ONDA ya es quien instaló la versión
     * actual (la primera actualización por esta vía pide confirmación una vez).
     */
    static boolean canInstallSilently(Context context) {
        if (Build.VERSION.SDK_INT < 31) return false;
        try {
            PackageManager manager = context.getPackageManager();
            if (!manager.canRequestPackageInstalls()) return false;
            String installer = manager.getInstallSourceInfo(context.getPackageName()).getInstallingPackageName();
            return context.getPackageName().equals(installer);
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * Instala con una sesión de PackageInstaller: así ONDA queda como instalador de
     * la app y las siguientes actualizaciones pueden aplicarse sin confirmación.
     */
    private static void installWithSession(Context context, File file, int versionCode) throws Exception {
        android.content.pm.PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        android.content.pm.PackageInstaller.SessionParams params =
                new android.content.pm.PackageInstaller.SessionParams(android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(file.length());
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(android.content.pm.PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int sessionId = installer.createSession(params);
        try (android.content.pm.PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream input = new java.io.FileInputStream(file);
                 java.io.OutputStream output = session.openWrite("onda.apk", 0, file.length())) {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                session.fsync(output);
            }
            Intent callback = new Intent(context, UpdateInstallReceiver.class)
                    .setAction(UpdateInstallReceiver.ACTION)
                    .setPackage(context.getPackageName())
                    .putExtra("versionCode", versionCode);
            int flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? android.app.PendingIntent.FLAG_MUTABLE : 0);
            android.app.PendingIntent pending = android.app.PendingIntent.getBroadcast(context, sessionId, callback, flags);
            session.commit(pending.getIntentSender());
        } catch (Exception error) {
            try { installer.abandonSession(sessionId); } catch (Exception ignored) { /* ya cerrada */ }
            throw error;
        }
    }

    /** Returns true when Android first needs the user to allow package installs from ONDA. */
    static boolean install(Activity activity, int versionCode, String versionName, String expectedSha256, boolean classic) throws Exception {
        validateMetadata(versionCode, versionName, expectedSha256);
        File file = new File(new File(activity.getFilesDir(), "updates"), "onda-update-" + versionCode + ".apk");
        verifyApk(activity, file, versionCode, versionName, expectedSha256);
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()));
            activity.startActivity(settings);
            return true;
        }
        if (!classic) {
            try {
                installWithSession(activity.getApplicationContext(), file, versionCode);
                return false;
            } catch (Exception sessionFailed) {
                // Respaldo: el instalador clásico del sistema.
            }
        }
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", file);
        Intent installer = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, APK_MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(installer);
        return false;
    }

    private static HttpURLConnection openFollowingHttpsRedirects(String firstUrl) throws IOException {
        String current = firstUrl;
        for (int redirects = 0; redirects <= 4; redirects++) {
            current = validateHttpsUrl(current);
            HttpURLConnection connection = (HttpURLConnection) new URL(current).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            connection.setRequestProperty("Accept", APK_MIME + ", application/octet-stream");
            connection.setRequestProperty("User-Agent", "ONDA-Android-Update");
            int status = connection.getResponseCode();
            if (status == HttpURLConnection.HTTP_MOVED_PERM || status == HttpURLConnection.HTTP_MOVED_TEMP ||
                    status == HttpURLConnection.HTTP_SEE_OTHER || status == 307 || status == 308) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null || redirects == 4) throw new IOException("El enlace de actualización redirigió de forma inesperada.");
                current = new URL(new URL(current), location).toString();
                continue;
            }
            return connection;
        }
        throw new IOException("Demasiadas redirecciones al descargar el APK.");
    }

    private static String validateHttpsUrl(String raw) throws IOException {
        try {
            URI uri = new URI(raw);
            URL url = uri.toURL();
            String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
            if (!"https".equalsIgnoreCase(url.getProtocol()) || host.isEmpty() || uri.getUserInfo() != null ||
                    host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
                    host.matches("[0-9.]+") || host.contains(":")) throw new IOException();
            return url.toString();
        } catch (Exception invalid) {
            throw new IOException("La URL de actualización no es un enlace HTTPS válido.");
        }
    }

    private static void validateMetadata(int versionCode, String versionName, String sha256) throws IOException {
        if (versionCode < 1 || versionName == null || !versionName.matches("[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}") ||
                sha256 == null || !sha256.matches("(?i)[0-9a-f]{64}")) throw new IOException("Los datos de verificación de la actualización no son válidos.");
    }

    private static void verifyApk(Context context, File file, int expectedVersionCode, String expectedVersionName, String expectedSha256) throws Exception {
        if (!file.isFile() || file.length() <= 0 || file.length() > MAX_APK_BYTES) throw new IOException("No hay un APK completo para instalar.");
        if (!expectedSha256.equalsIgnoreCase(sha256(file))) throw new IOException("La verificación SHA-256 del APK no coincide.");
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (candidate == null || !context.getPackageName().equals(candidate.packageName)) throw new IOException("El APK no pertenece a ONDA.");
        long candidateCode = Build.VERSION.SDK_INT >= 28 ? candidate.getLongVersionCode() : candidate.versionCode;
        if (candidateCode != expectedVersionCode || !expectedVersionName.equals(candidate.versionName)) throw new IOException("La versión interna del APK no coincide con el feed.");
        PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
        long installedCode = Build.VERSION.SDK_INT >= 28 ? installed.getLongVersionCode() : installed.versionCode;
        if (candidateCode <= installedCode) throw new IOException("El APK no es una versión más reciente que la instalada.");
        if (!signers(candidate).equals(signers(installed))) throw new IOException("La firma del APK no coincide con la instalación actual de ONDA.");
    }

    private static Set<String> signers(PackageInfo info) throws IOException {
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28) {
            if (info.signingInfo == null) throw new IOException("El APK no incluye una firma Android verificable.");
            signatures = info.signingInfo.getApkContentsSigners();
        } else signatures = info.signatures;
        if (signatures == null || signatures.length == 0) throw new IOException("El APK no incluye una firma Android verificable.");
        Set<String> values = new HashSet<>();
        for (Signature signature : signatures) values.add(signature.toCharsString());
        return values;
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        return hex(digest.digest());
    }

    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return result.toString();
    }
}
