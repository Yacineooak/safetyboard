// @ts-check
/** Pages anyone can open: the sign-in page; mobile profile. */
const { config } = require('./shared.cjs');

module.exports = config({
  urls: ['/login'],
  group: 'public',
  profile: 'mobile',
});
