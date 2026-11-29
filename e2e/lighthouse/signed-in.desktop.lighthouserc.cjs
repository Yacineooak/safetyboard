// @ts-check
/** Signed-in pages, after a scripted Keycloak sign-in (sign-in.cjs); desktop profile. */
const { config } = require('./shared.cjs');

module.exports = config({
  urls: ['/', '/incidents', '/actions'],
  group: 'signed-in',
  profile: 'desktop',
  puppeteerScript: './lighthouse/sign-in.cjs',
});
