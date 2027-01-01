/** Checks who can read and change what, on the cloud of this process. */
import { checkAccess } from "./access";
import { startCloud } from "./people";

await startCloud();
await checkAccess();
console.log("Access checks passed");
process.exit();
