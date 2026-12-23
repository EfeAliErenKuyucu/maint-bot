#!/usr/bin/env node
import { runAction } from './src/action.js';

runAction(process.env)
  .then((outcome) => {
    if (!outcome) process.exitCode = 0;
  })
  .catch((error) => {
    console.error(`::error::${error?.message ?? error}`);
    process.exitCode = 1;
  });
