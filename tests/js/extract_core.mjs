// Extract the inline #lab-core script from the built index.html and evaluate it
// in a fresh V8 context, returning the LabCore object. Used by node:test and by
// the cross-validation script so the exact shipped code is what gets tested.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

export async function loadCore(indexPath = 'index.html') {
  const html = await readFile(indexPath, 'utf8');
  const m = html.match(/<script id="lab-core">\n([\s\S]*?)\n<\/script>/);
  if (!m) { throw new Error('lab-core script not found in ' + indexPath); }
  const context = vm.createContext({ console });
  vm.runInContext(m[1], context, { filename: 'lab-core.js' });
  if (!context.LabCore) { throw new Error('LabCore not defined by lab-core script'); }
  return context.LabCore;
}
