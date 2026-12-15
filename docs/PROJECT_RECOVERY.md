# Kinetix Project Recovery

Kinetix keeps project restore points alongside the local IndexedDB project library.

- A checkpoint is created at most once every 15 minutes during autosave.
- Manual saves and project switches can create additional named checkpoints.
- The newest six recovery points are retained per project; older snapshots are pruned automatically.
- Restore first keeps the current saved project as a `before-restore` checkpoint, then replaces the current named project and autosave with the selected snapshot.
- Recovery history is local to this device and browser/Electron profile. It is not cloud-synced and does not replace portable project exports or external media backups.

Open **Project Manager → History** beside a project to inspect, restore, or delete its recovery points.

The native video decoder and hardware video encoder remain separate engineering milestones. This recovery feature does not change the existing Chromium playback or FFmpeg/libx264 software-encoding paths.
