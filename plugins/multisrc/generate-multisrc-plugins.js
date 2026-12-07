import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

// type GeneratedScript = {
//   lang: string;
//   filename: string;
//   pluginScript: string;
// };

// export type ScrpitGeneratorFunction = () => GeneratedScript[];

const isScriptGenerator = s => {
  return !!s && typeof s === 'function';
};

export const generate = async (
  name,
  {
    multisrcDir = path.resolve('./plugins/multisrc'),
    pluginsDir = path.resolve('./plugins'),
  } = {},
) => {
  try {
    const generatorUrl = pathToFileURL(
      path.join(multisrcDir, name, 'generator.js'),
    ).href;
    const generateAll = (await import(generatorUrl)).generateAll;
    if (!isScriptGenerator(generateAll)) {
      console.error(`${name} is broken! Missing generateAll export\n`);
      return false;
    }
    const sources = generateAll();
    for (let source of sources) {
      const { lang, filename, pluginScript } = source;
      if (!lang || !filename || !pluginScript) {
        console.warn(name, ': lang, filename, pluginScript are required!');
        continue;
      }
      const filePath = path.join(
        pluginsDir,
        lang.toLowerCase(),
        filename.replace(/[\s-.]+/g, '') + `[${name}].ts`,
      );
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, pluginScript, { encoding: 'utf-8' });
    }
    return true;
  } catch (e) {
    console.error(`${name} is broken! ${e}\n`);
    return false;
  }
};

export const run = async ({
  multisrcDir = path.resolve('./plugins/multisrc'),
  pluginsDir = path.resolve('./plugins'),
} = {}) => {
  const sources = fs
    .readdirSync(multisrcDir)
    .filter(
      name =>
        fs.lstatSync(path.join(multisrcDir, name)).isDirectory() &&
        !name.endsWith('.broken'),
    );

  const failed = [];
  for (let name of sources) {
    const success = await generate(name, { multisrcDir, pluginsDir });
    if (success) console.log(`[${name}] OK`);
    else failed.push(name);
  }

  if (failed.length > 0) {
    console.error(`Multisrc generation failed for: ${failed.join(', ')}`);
    return false;
  }
  return true;
};

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const ok = await run();
  if (!ok) {
    process.exitCode = 1;
  }
}
