const fs = require('node:fs')
const path = require('node:path')
const { NtExecutable, NtExecutableResource, Data, Resource } = require('resedit')

// Run before electron-builder signs the output. The real Electron process is
// separate from our launcher, so both executables need Automnia resources.
function brandWindowsExecutable(file, iconPath, appInfo) {
  const executable = NtExecutable.from(fs.readFileSync(file), { ignoreCert: true })
  const resources = NtExecutableResource.from(executable)
  const icon = Data.IconFile.from(fs.readFileSync(iconPath))
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
  for (const group of groups.length ? groups : [{ id: 1, lang: 1033 }]) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icon.icons.map((entry) => entry.data))
  }
  const versions = Resource.VersionInfo.fromEntries(resources.entries)
  for (const version of versions.length ? versions : [Resource.VersionInfo.createEmpty()]) {
    version.setFileVersion(appInfo.shortVersion || appInfo.buildVersion || appInfo.version)
    version.setProductVersion(appInfo.version)
    const languages = version.getAllLanguagesForStringValues()
    for (const language of languages.length ? languages : [{ lang: 1033, codepage: 1200 }]) {
      version.setStringValues(language, {
        CompanyName: appInfo.companyName || 'Automnia AI',
        FileDescription: appInfo.productName,
        ProductName: appInfo.productName,
        InternalName: appInfo.productFilename,
        OriginalFilename: path.basename(file),
        LegalCopyright: appInfo.copyright || '',
      })
    }
    version.outputToResourceEntries(resources.entries)
  }
  resources.outputResource(executable)
  fs.writeFileSync(file, Buffer.from(executable.generate()))
}

module.exports = { brandWindowsExecutable }
