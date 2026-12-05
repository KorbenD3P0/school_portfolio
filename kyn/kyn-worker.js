// kyn-worker.js: runs the real Kill Your Neighbor Python code in Pyodide.
// It lives in a Web Worker so that Python's blocking input() can pause here
// (Atomics.wait) until the terminal on the page sends back what the player typed.

const PYODIDE_VERSION = "0.29.5";
importScripts(`https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.js`);

let ctrl, data; // shared memory: ctrl[0] = "line ready" flag, ctrl[1] = byte length, ctrl[2] = terminal width in columns

function readInput() {
  // Block until the page writes a line and flips the flag.
  Atomics.wait(ctrl, 0, 0);
  const n = ctrl[1];
  const line = new TextDecoder().decode(data.slice(0, n)); // slice() copies out of shared memory
  Atomics.store(ctrl, 0, 0);
  return line;
}

self.kynWrite = (s) => postMessage({ type: "out", text: String(s) });
self.kynNeedInput = () => postMessage({ type: "need-input" });
self.kynReadInput = readInput;
self.kynCols = () => Atomics.load(ctrl, 2) || 80; // live width, so output wrapping follows the screen

const BOOT = `
import sys, os, shutil, builtins, js, runpy

class _Term:
    def write(self, s):
        js.kynWrite(s)
        return len(s)
    def flush(self):
        pass
    def isatty(self):
        return True

sys.stdout = _Term()
sys.stderr = _Term()

def _input(prompt=""):
    if prompt:
        sys.stdout.write(str(prompt))
    js.kynNeedInput()
    return js.kynReadInput()

builtins.input = _input

# There is no real terminal here, so shutil.get_terminal_size() would always say 80.
# Report the width of the on-page terminal instead (the game's output.py uses this to word-wrap).
def _term_size(fallback=(80, 24)):
    return os.terminal_size((js.kynCols(), 24))

shutil.get_terminal_size = _term_size
sys.path.insert(0, "/kyn")
`;

onmessage = async (e) => {
  const msg = e.data;
  if (msg.type !== "start") return;
  ctrl = new Int32Array(msg.ctrl);
  data = new Uint8Array(msg.data);

  try {
    postMessage({ type: "status", text: "Loading Python…" });
    const pyodide = await loadPyodide();

    pyodide.FS.mkdirTree("/kyn");
    for (const [name, text] of Object.entries(msg.files)) {
      pyodide.FS.writeFile(`/kyn/${name}`, text);
    }
    pyodide.runPython(BOOT);

    postMessage({ type: "ready" });
    try {
      pyodide.runPython(`runpy.run_path("/kyn/main.py", run_name="__main__")`);
    } catch (err) {
      // Python exceptions (including the game ending with an error) come through here.
      postMessage({ type: "out", text: `\n\x1b[31m${err.message}\x1b[0m\n` });
    }
    postMessage({ type: "done" });
  } catch (err) {
    postMessage({ type: "error", text: String(err && err.message ? err.message : err) });
  }
};
