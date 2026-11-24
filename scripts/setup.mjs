import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const secret = () => randomBytes(32).toString("hex");
const password = secret();
try {
  writeFileSync(
    ".env",
    [
      "RAIL_MODE=simulation",
      "DB_PASSWORD=" + password,
      "DATABASE_URL=postgres://rail:" + password + "@127.0.0.1:55439/rail",
      "AGENT_TOKEN=" + secret(),
      "OPERATOR_TOKEN=" + secret(),
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 },
  );
  console.log("Created local simulation configuration.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Using existing configuration.");
}
