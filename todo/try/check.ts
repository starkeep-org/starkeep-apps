/** Checks who can read and change what, on the stand-in for the cloud. */
import { checkAccess, checkFiles } from "./access";
import { callerOf, startPeople } from "./people";

const appOf = await startPeople(() => "");
await checkAccess(appOf, callerOf);
await checkFiles(appOf, callerOf);
console.log("Access checks passed");
