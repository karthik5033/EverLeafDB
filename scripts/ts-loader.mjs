import { register } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const hooksCode = `
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const frontendRoot = ${JSON.stringify(path.resolve(process.cwd(), "frontend"))};
const srcRoot = path.join(frontendRoot, "src");
const require = createRequire(path.join(frontendRoot, "package.json"));
const ts = require(path.join(frontendRoot, "node_modules/typescript"));

function tryFile(base) {
  for (const ext of ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"]) {
    const candidate = base + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") {
    return { url: pathToFileURL(path.join(frontendRoot, "node_modules/next/server.js")).href, shortCircuit: true };
  }
  if (specifier.startsWith("@/")) {
    const target = tryFile(path.join(srcRoot, specifier.slice(2)));
    if (target) return { url: target, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const target = tryFile(path.resolve(parentDir, specifier));
    if (target) return { url: target, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(".ts") || url.endsWith(".tsx")) {
    const source = fs.readFileSync(fileURLToPath(url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true
      },
      fileName: fileURLToPath(url)
    });
    return { format: "module", source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(hooksCode).toString("base64")}`, pathToFileURL("./"));
