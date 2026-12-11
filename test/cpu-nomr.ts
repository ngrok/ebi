// TEMPORARY experiment: turn off V8's memory reducer in a server process.
import { setFlagsFromString } from "node:v8";

setFlagsFromString("--no-memory-reducer");
