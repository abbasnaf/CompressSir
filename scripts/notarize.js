"use strict";

const fs = require("fs");
const path = require("path");
const { notarize } = require("@electron/notarize");

/**
 * electron-builder afterSign hook.
 *
 * Notarization is opt-in: it runs only when all three Apple credentials are
 * present. Unsigned local and CI builds skip this step and still complete.
 */
exports.default = async function notarizeApp(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName !== "darwin") return;

  const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
  if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
    console.log("Skipping notarization: APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID are not all set.");
    return;
  }

  if (!packager || !packager.appInfo) {
    console.log("Skipping notarization: could not determine the application bundle.");
    return;
  }

  const appPath = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  if (!fs.existsSync(appPath)) {
    console.log(`Skipping notarization: ${appPath} does not exist.`);
    return;
  }

  console.log(`Notarizing ${appPath} with Apple notary service...`);

  await notarize({
    appPath,
    appleId: APPLE_ID,
    appleIdPassword: APPLE_APP_SPECIFIC_PASSWORD,
    teamId: APPLE_TEAM_ID,
  });

  console.log("Notarization finished.");
};
