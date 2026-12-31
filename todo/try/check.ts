/** Checks who can read and change what, on the stand-in for the cloud. */
import { checkAccess } from "./access";
import { callerOf, startPeople } from "./people";

await checkAccess(await startPeople(() => ""), callerOf);
console.log("Access checks passed");
