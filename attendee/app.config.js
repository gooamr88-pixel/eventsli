/**
 * app.json plus one thing it can't say: where Google's Firebase file is.
 *
 * Android push goes through Firebase (2026-12-02), which needs
 * google-services.json inside the build. The file is kept OUT of git (the
 * repository is on GitHub) and handed to EAS as a file variable:
 *
 *   npx eas-cli@latest env:create --name GOOGLE_SERVICES_JSON --type file
 *     --value ./google-services.json --visibility secret
 *     --environment preview --environment production --environment development
 *
 * On EAS the variable is the file's path. On this PC a google-services.json
 * next to this file is used. Without either, the app builds as before and
 * Android simply gets no pushes. Steps: docs/ANDROID-PUSH.md.
 */
const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const local = path.join(__dirname, 'google-services.json');
  const file = process.env.GOOGLE_SERVICES_JSON || (fs.existsSync(local) ? './google-services.json' : null);
  if (!file) return config;
  return { ...config, android: { ...config.android, googleServicesFile: file } };
};
