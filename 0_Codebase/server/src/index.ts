import express from "express";
import path from "node:path";
import { copyFile, mkdir, rename } from "node:fs/promises";

const app = express();

const ROOT = path.resolve(import.meta.dirname, "../../..");
const SANDBOX = path.join(ROOT, "1_Source", "sandbox");
const STAGED = path.join(ROOT, "1_Source", "staged");
const DESTINATION = path.join(ROOT, "2_Destination");

const TEST_FILE = "test.png";

async function transferFile(fromDir: string, toDir: string, fileName: string) {
  await mkdir(toDir, { recursive: true });
  await rename(path.join(fromDir, fileName), path.join(toDir, fileName));
}

app.post("/api/to_staged", async (req, res) => {
  try {
    await transferFile(SANDBOX, STAGED, TEST_FILE);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

app.post("/api/to_raw", async (req, res) => {
  try {
    await transferFile(STAGED, SANDBOX, TEST_FILE);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// app.post("/api/to_destination", async (req, res) => {
//   try {
//     await transferFile(STAGED, DIRNAME? like custom whatever, TEST_FILE);
//     res.json({ ok: true });
//   } catch (err) {
//     res.status(500).json({ ok: false, error: String(err) });
//   }
// });

// FIX: uncommented, this is what actually opens the port
app.listen(3000, "127.0.0.1", () => {
  console.log("Server running at http://127.0.0.1:3000");
});