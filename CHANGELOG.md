# Changelog

## Unreleased

### Fixed

- **Update** adds the import of a new component also in Python classes and next to imports that take several lines.
- **Update** does not replace a small class when the page redirects to another one, such as a login. It says which generated methods, such as `fillForm`, are gone or renamed.
- A component that you wrote yourself is left alone, and one that you deleted gets its earlier names back.
- **Check** reports selectors that Playwright cannot read as broken, and accepts pages whose elements are all in components.
- Locators by text, role or position find the right element when a page has the same text, placeholder or button elsewhere, also in web components.
- Names that end with "locator" work in form methods, in Python, and when they are saved in the web app.
- Pages that move on to another page by themselves, very long links, and test id attributes in capital letters.
- Addresses with values of one session are not used in classes or in `.page-objects/`.
- Closing the login window ends its browser.
- `generate --project` does not replace the description of a class in another language.
- The example test does not select table rows that the filters of the page have hidden.
- JavaScript classes are not added to a project with ES modules, where they cannot be loaded.
- `page-objects-ignore` behind a locator no longer keeps the locator in the next line from being checked.
- The browser has 30 seconds to start instead of 10, which the first start in a container can need.
- Clearer messages for a second `init`, an address without `https://`, and a class without an address.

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
