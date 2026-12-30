// Entry point for `node --test tests/`: Node 22 and later load a directory
// argument as a module instead of searching it for test files.

'use strict';

const fs   = require('node:fs');
const path = require('node:path');

fs.readdirSync(__dirname)
  .filter(file => file.endsWith('.test.js'))
  .forEach(file => require(path.join(__dirname, file)));
