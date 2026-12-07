import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';

// type GeneratedScript = {
//   lang: string;
//   filename: string;
//   pluginScript: string;
// };

// export type ScrpitGeneratorFunction = () => GeneratedScript[];

const MULTISRC_DIR = path.resolve('./plugins/multisrc');
const PLUGINS_DIR = path.resolve('./plugins');

const isScriptGenerator = s => {
  return !!s && typeof s === 'function';
};

const generate = async name => {
  try {
    const generatorUrl = pathToFileURL(
      path.join(MULTISRC_DIR, name, 'generator.js'),
    ).href;
    const generateAll = (await import(generatorUrl)).generateAll;
    if (!isScriptGenerator(generateAll)) {
      console.error(`${name} is broken! Missing generateAll export\n`);
      return false;
    }
    const sources = generateAll();
    let hasInvalidSource = false;
    for (let source of sources) {
      const { lang, filename, pluginScript } = source;
      if (!lang || !filename || !pluginScript) {
        console.error(name, ': lang, filename, pluginScript are required!');
        hasInvalidSource = true;
        continue;
      }
      const filePath = path.join(
        PLUGINS_DIR,
        lang.toLowerCase(),
        filename.replace(/[\s-.]+/g, '') + `[${name}].ts`,
      );
      fs.writeFileSync(filePath, pluginScript, { encoding: 'utf-8' });
    }
    return !hasInvalidSource;
  } catch (e) {
    console.error(`${name} is broken! ${e}\n`);
    return false;
  }
};

const run = async () => {
  const sources = fs
    .readdirSync(MULTISRC_DIR)
    .filter(
      name =>
        fs.lstatSync(path.join(MULTISRC_DIR, name)).isDirectory() &&
        !name.endsWith('.broken'),
    );

  const failed = [];
  for (let name of sources) {
    const success = await generate(name);
    if (success) console.log(`[${name}] OK`);
    else failed.push(name);
  }

  if (failed.length > 0) {
    console.error(`Multisrc generation failed for: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
};

run();
