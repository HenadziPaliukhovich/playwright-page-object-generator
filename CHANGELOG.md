# Changelog

## 1.0.0

### Added

- **Updates**: `update` and the Project view open the pages again and replace only the generated part of a class. Your own methods, the names and the elements you left out stay. Changes are shown before they are saved.
- **Check**: `check` counts the matches of every locator on the real pages, also in classes written by hand. Its exit code and `--json` output are made for CI.
- **Several pages** in one `page-objects.config.json`, and classes for shared parts such as a header.
- **Logins**: log in once in a browser window. The generator and the generated tests use the saved login.
- Settings for opening a page: device, window size, element to wait for, elements to click first, untrusted certificates, internal network.
- Settings for the class: test id attribute, preferred locators, names with the kind of element, only one part of the page.
- Controls in open shadow roots, and one locator for a button that repeats in cards.
- `npx` command, npm package and Docker image.

### Changed

- The web app has a new layout with a dark theme. **Fetch** and **Generate** are one step.
- A new project contains `.page-objects/`. Commit this folder: updates need it.
- `npm run generate -- …` still works. The installed command is `playwright-page-object-generator generate …`.

### Classes from earlier versions

They keep working in your tests, and `check pages/LoginPage.ts` checks them. They have no marked generated part, so `update` does not touch them. To update such a class from now on, move it away, generate it again, and copy your own methods below `endregion`.
