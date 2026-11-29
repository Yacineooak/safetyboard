// @ts-check
/** Signed-in pages, after a scripted Keycloak sign-in (sign-in.cjs); mobile profile. */
const { config } = require('./shared.cjs');

module.exports = config({
  urls: ['/', '/incidents', '/actions'],
  group: 'signed-in',
  profile: 'mobile',
  puppeteerScript: './lighthouse/sign-in.cjs',
});
