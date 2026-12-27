// Runs entirely inside QuickJS. No browser, Node or Tauri bindings are exposed.
(() => {
  const format = (item) => {
    if (typeof item === "object" && item !== null) {
      try { return JSON.stringify(item) ?? String(item); } catch { /* circular */ }
    }
    return String(item);
  };
  let output = "", overflow = false, lines = 0;
  function log(...args) {
    if (overflow) throw new RangeError("输出太长，请检查循环");
    const line = args.map(format).join(" ");
    if (output.length + line.length + 1 > 8192 || lines >= 500) {
      overflow = true;
      throw new RangeError("输出太长，请检查循环");
    }
    output += (lines++ ? "\n" : "") + line;
  }
  Object.defineProperty(globalThis, "console", {
    value: Object.freeze({ log, info: log, warn: log, error: log })
  });
  Object.defineProperty(globalThis, "__studioOutput", {
    value: () => {
      if (overflow) throw new RangeError("输出太长，请检查循环");
      return output;
    }
  });
})();
