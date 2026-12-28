import fs from 'node:fs';
import path from 'node:path';
export const DEFAULT_LOCK_PATH = path.resolve(process.cwd(), '.blitz-football.lock');
function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err) {
        return err?.code === 'EPERM';
    }
}
export function acquireProcessLock(lockPath = DEFAULT_LOCK_PATH) {
    if (fs.existsSync(lockPath)) {
        const raw = fs.readFileSync(lockPath, 'utf8').trim();
        const existingPid = Number.parseInt(raw, 10);
        if (existingPid !== process.pid && isPidAlive(existingPid)) {
            throw new Error(`Another Blitz Football instance (PID ${existingPid}) is already running. Stop it before starting a new one so Discord interactions do not collide.`);
        }
    }
    fs.writeFileSync(lockPath, String(process.pid), 'utf8');
}
export function releaseProcessLock(lockPath = DEFAULT_LOCK_PATH) {
    try {
        if (!fs.existsSync(lockPath))
            return;
        const raw = fs.readFileSync(lockPath, 'utf8').trim();
        if (Number.parseInt(raw, 10) === process.pid) {
            fs.unlinkSync(lockPath);
        }
    }
    catch {
        // Best-effort cleanup on shutdown
    }
}
