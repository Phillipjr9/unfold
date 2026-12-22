// Copy the font library and the OCR engine out of node_modules into public/, so
// the app serves them itself instead of calling a CDN. Runs before dev and build.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const root = join(dirname(new URL(import.meta.url).pathname), "..");
const target = join(root, "public", "vendor");
const packageDir = (name) => dirname(require.resolve(`${name}/package.json`));

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

rmSync(target, { recursive: true, force: true });

const families = JSON.parse(readFileSync(join(root, "src/lib/fonts/library.json"), "utf8"));
let fonts = 0;
for (const family of families) {
  const source = packageDir(`@fontsource/${family.id}`);
  for (const style of family.styles) {
    const [weight, slant] = [style.slice(0, 3), style.endsWith("i") ? "italic" : "normal"];
    for (const subset of family.latinExt ? ["latin", "latin-ext"] : ["latin"]) {
      const file = `${family.id}-${subset}-${weight}-${slant}.woff`;
      copy(join(source, "files", file), join(target, "fonts", file));
      fonts += 1;
    }
  }
  // Each font's licence has to travel with it.
  const licence = join(source, "LICENSE");
  if (existsSync(licence)) copy(licence, join(target, "fonts", "licences", `${family.id}.txt`));
}

const tesseract = packageDir("tesseract.js");
const core = packageDir("tesseract.js-core");
copy(join(tesseract, "dist", "worker.min.js"), join(target, "tesseract", "worker.min.js"));
for (const name of ["tesseract-core-lstm", "tesseract-core-simd-lstm", "tesseract-core-relaxedsimd-lstm"]) {
  copy(join(core, `${name}.wasm.js`), join(target, "tesseract", "core", `${name}.wasm.js`));
}
copy(
  join(packageDir("@tesseract.js-data/eng"), "4.0.0_best_int", "eng.traineddata.gz"),
  join(target, "tesseract", "lang", "eng.traineddata.gz"),
);

// Stand-ins pdf.js draws with when a PDF names a built-in font without a file.
cpSync(join(packageDir("pdfjs-dist"), "standard_fonts"), join(target, "pdfjs"), { recursive: true });

console.log(`Vendored ${fonts} font files, the OCR engine and pdf.js fonts into public/vendor.`);
