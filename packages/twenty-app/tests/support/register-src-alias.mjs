// `node --test --import ./tests/support/register-src-alias.mjs …`
import { register } from 'node:module';

register('./src-alias-hooks.mjs', import.meta.url);
