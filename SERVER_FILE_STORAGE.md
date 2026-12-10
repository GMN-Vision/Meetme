# Shared files on server disk

New file and media uploads use the Next.js Node server's disk. MongoDB stores file metadata and storage reservations. Existing Supabase uploads stay listed and downloadable; they are not moved automatically.

Set `FILE_STORAGE_PATH=/srv/melanam/meeting-files` in the deployed server environment. Create the directory with write access for the application user and mount it as a persistent volume. The default for development is `data/meeting-files` under the project. Keep this directory outside `public`. Back up both this volume and MongoDB.

All application instances must mount the same storage directory and use the same MongoDB database. An ephemeral serverless filesystem is unsuitable for this storage mode. Existing Supabase credentials remain necessary for accessing and accounting for older uploads.

The browser reserves space and uploads sequential chunks of up to 4 MiB, with percentage progress. If a proxy returns HTTP 413, the browser retries the rejected chunk at the same offset with smaller requests, down to 64 KiB. Allowing at least 5 MiB request bodies (for example, Nginx `client_max_body_size 5m;`) avoids that extra negotiation. Downloads stream from disk and support byte ranges. Set proxy timeouts to accommodate large downloads and slow connections. Changes take effect after restarting the application with the new environment.

Uploads accept all file extensions, including PNG, JPG/JPEG, MP4, documents, and archives, regardless of uppercase extensions or missing browser MIME types. Plan and workspace size limits still apply. Browser preview/playback support is separate from accepting a file for sharing.

Every joined participant can present shared audio/video, images, PDFs, and PowerPoint from Files. PowerPoint previews require LibreOffice on the app server (`LIBREOFFICE_PATH` for a nonstandard executable path), and convert decks up to 100 MB to static PDF slides. The original file is unchanged. Images and slides use a dedicated viewer tab and Jitsi screen sharing; the browser asks the presenter which tab/window to share. Common audio extensions include MP3, WAV, OGG/OGA, M4A, AAC, FLAC, and Opus. Playback depends on the attendee browser's codec support.

HTML files open in a sandboxed preview with scripts and external assets disabled. Legacy Word `.doc` files open in OmniEdit, with a LibreOffice PDF fallback for documents up to 100 MB. Participants can download the original files from Share File.

Current per-file limits are Free 250 MB, Pro 1 GB, Business 5 GB and Enterprise 10 GB. Workspace storage is 1 GB, 50 GB, 250 GB and uncapped respectively. Limits are enforced on the server before bytes are accepted; pending uploads reserve their full declared size. Uploads are charged to the uploader's workspace. The interface shows the plan limit and available storage.

Failed browser uploads attempt to delete their partial file and release the reservation. Abandoned uploads expire after 24 hours; expired partial files are removed when another upload starts. Reservations expire even if no new uploads arrive. Files are only listed after all bytes have been written. Files keep their original names for download. Uploaders, meeting hosts and administrators can delete server files.

Filesystem locks in `.locks` coordinate writes and quota reservations. Simultaneous uploads to one workspace wait for the first reservation to finish, up to 30 seconds, so separate devices can start uploads without an immediate lock error. Every app instance handling these requests must mount the same `FILE_STORAGE_PATH`; otherwise a later upload chunk may reach a server that cannot see the reserved file. If an application process is forcibly terminated during a write, stop all app instances before removing stale lock files from that directory, then restart. Do not remove locks while uploads are active.

The implementation has been checked locally; deployment volume mounts, disk capacity and proxy settings must be configured on the actual host. No existing remote files are deleted or migrated by this change.
