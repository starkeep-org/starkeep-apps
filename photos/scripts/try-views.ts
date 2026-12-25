/**
 * Start cloud Photos on this computer with invented photos, to look at the
 * photos of another member. No cloud, no account and no own photo takes part.
 *
 *   pnpm --filter photos-web try:views
 */
import { fillLibraries, startStandInCloud } from "../e2e/stand-in-cloud";

const cloud = await startStandInCloud(Number(process.env.PORT ?? 4461));
cloud.reset();
fillLibraries(cloud);
// The other member's newest photos arrive after the page shows, above the own ones.
for (let i = 1; i <= 12; i++) {
  const taken = new Date(Date.UTC(2026, 11, 20, i)).toISOString();
  cloud.theirs.add({ name: `Party ${i}`, capturedAt: taken, arrivedAt: taken });
}
cloud.theirs.delay = 1_500;
cloud.own.pageSize = 40;
cloud.theirs.pageSize = 40;
console.log(`Photos with invented photos: ${cloud.url}\nStop it with Ctrl+C.`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => void cloud.close().then(() => process.exit(0)));
}
