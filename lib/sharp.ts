import "server-only";
import sharp from "sharp";

// Limit libvips worker threads and disable its internal operation cache so
// background image processing doesn't saturate all CPU cores or bloat native
// RSS memory under Linux glibc (which otherwise triggers PM2 max_memory_restart).
sharp.concurrency(1);
sharp.cache(false);

export { sharp };
export default sharp;
