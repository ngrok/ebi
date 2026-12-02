// Serves one built fixture and writes its URL as the first line of stdout.
// Usage: node test/serve.ts <site|app> [port]
import { listen } from "./harness.ts";

const [name = "site", port = "0"] = process.argv.slice(2);
process.stdout.write(`${await listen(name, Number(port))}\n`);
