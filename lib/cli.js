'use strict'

const { parseArgs } = require('node:util')
const {
  parseRegistryPackageSpec,
  UNSUPPORTED_PACKAGE_SPEC
} = require('./helpers/registryPackageSpec')
const { parseJsonRegistryPackageSpec } = require('./helpers/jsonPackageSpec')
const { isCodingAgentEnvironment } = require('./helpers/codingAgentEnvironment')
const pkg = require('../package.json')
const { parsePackageManagerArguments } = require('./helpers/packageManagerArgumentParser')

const INSTALL_SUBCOMMANDS = new Set([
  'install',
  'i',
  'add',
  'isntall',
  'in',
  'ins',
  'inst',
  'insta',
  'instal',
  'isnt',
  'isnta',
  'isntal'
])

class CliParser {
  static registryConfigArgs(values = {}) {
    return ['registry', 'userconfig', 'globalconfig'].flatMap((key) =>
      values[key] ? [`--${key}=${values[key]}`] : []
    )
  }

  static isInstallSubcommand(token) {
    return INSTALL_SUBCOMMANDS.has(token)
  }
  static exit({ errorCode, message, spinner }) {
    if (spinner && spinner.isSpinning) {
      spinner.stop()
    }

    if (message) {
      console.error('\n')
      console.error(message)
    }

    // Ensure errorCode is always a number
    const exitCode = typeof errorCode === 'number' ? errorCode : -1
    process.exit(exitCode)
  }

  static async exitAfterOutput(errorCode) {
    // Empty writes complete after any output already queued on these streams.
    await Promise.all(
      [process.stdout, process.stderr].map(
        (stream) => new Promise((resolve) => stream.write('', () => resolve()))
      )
    )
    CliParser.exit({ errorCode })
  }

  static _extractPackagesFromPositionals(positionals, earlyExitNoInstall = false, json = false) {
    let packages = []
    if (positionals.length > 0) {
      const command = positionals[0]

      if (this.isInstallSubcommand(command)) {
        packages = positionals.slice(1)
      } else if (!earlyExitNoInstall) {
        // Treat first positional as package if no explicit command
        packages = positionals
      }
      // earlyExitNoInstall + non-install: packages stay [] (npq-hero)
    }

    // Parse and normalize packages
    return packages.map((pkg, index) => {
      try {
        const parsedPackage = json
          ? parseJsonRegistryPackageSpec(pkg)
          : parseRegistryPackageSpec(pkg)
        return `${parsedPackage.name}@${parsedPackage.fetchSpec}`
      } catch (error) {
        if (error.code === UNSUPPORTED_PACKAGE_SPEC) {
          error.message += ` (package argument ${index + 1})`
        }
        throw error
      }
    })
  }

  static parseArgsFull() {
    const options = {
      'dry-run': { type: 'boolean' },
      plain: { type: 'boolean' },
      json: { type: 'boolean' },
      'allow-non-interactive-install': { type: 'boolean' },
      packageManager: { type: 'string' },
      pkgMgr: { type: 'string' },
      'disable-auto-continue': { type: 'boolean' },
      registry: { type: 'string' },
      userconfig: { type: 'string' },
      globalconfig: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }
    }

    const config = {
      options,
      allowPositionals: true,
      strict: false
    }

    const { values, positionals } = parseArgs(config)

    // Handle help
    if (values.help) {
      console.log(`Usage: npq install <package> [options]

Commands:
  install [package...]  install a package (required to run the package manager)

  With no install subcommand, npq audits packages only (current project deps from
  package.json, or package names you pass) and does not invoke npm install.

Options:
      --dry-run               Run checks only, don't install
      --plain                 Force non-rich text output
      --json                  Emit JSON and never install
      --allow-non-interactive-install Allow warning-only installs without a TTY
      --packageManager        Package Manager to use (default: npm)
      --pkgMgr                Alias for packageManager
      --disable-auto-continue Disable countdown; prompt when interactive
      --registry              npm registry used for audit and install
      --userconfig            Path to the user npm configuration file
      --globalconfig          Path to the global npm configuration file
  -h, --help                  Show help
  -v, --version               Show version

Environment Variables:
  NPQ_PKG_MGR                 Package manager to use; overrides --packageManager when set (default: npm)
  NPQ_DISABLE_AUTO_CONTINUE   Set to 'true' to disable auto-continue
  NPQ_ALLOW_NON_INTERACTIVE_INSTALL Set to 'true' to allow warning-only non-TTY installs

Examples:
  npq install express

curated by Liran Tal at https://github.com/lirantal/npq`)
      process.exit(0)
    }

    // Handle version
    if (values.version) {
      console.log(pkg.version)
      process.exit(0)
    }

    // Process install command and packages
    const explicitJson = values.json === true
    const installSubcommandExplicit =
      positionals.length > 0 && this.isInstallSubcommand(positionals[0])
    const codingAgentDetected = isCodingAgentEnvironment()
    const json = explicitJson || (codingAgentDetected && !installSubcommandExplicit)
    const jsonPackageParsing = explicitJson || codingAgentDetected
    const normalizedPackages = this._extractPackagesFromPositionals(
      positionals,
      false,
      jsonPackageParsing
    )
    const allowNonInteractiveInstall =
      !explicitJson &&
      (values['allow-non-interactive-install'] === true ||
        process.env.NPQ_ALLOW_NON_INTERACTIVE_INSTALL === 'true' ||
        (codingAgentDetected && installSubcommandExplicit))

    return {
      packages: normalizedPackages,
      packageManager: process.env.NPQ_PKG_MGR || values.packageManager || values.pkgMgr || 'npm',
      dryRun: values['dry-run'] || false,
      plain: values.plain || false,
      json,
      allowNonInteractiveInstall,
      disableAutoContinue:
        values['disable-auto-continue'] || process.env.NPQ_DISABLE_AUTO_CONTINUE === 'true',
      registryConfigArgs: this.registryConfigArgs(values),
      installSubcommandExplicit
    }
  }

  static parseArgsMinimal({ codingAgentEnvironment = isCodingAgentEnvironment() } = {}) {
    const packageManager = process.env.NPQ_PKG_MGR || 'npm'
    const { values, positionals } = parsePackageManagerArguments({
      packageManager,
      args: process.argv.slice(2)
    })
    const installSubcommandExplicit =
      positionals.length > 0 && this.isInstallSubcommand(positionals[0])
    const codingAgentInstall = codingAgentEnvironment && installSubcommandExplicit
    const jsonPackageParsing = codingAgentInstall
    const json = false
    const allowNonInteractiveInstall =
      codingAgentInstall || process.env.NPQ_ALLOW_NON_INTERACTIVE_INSTALL === 'true'
    let normalizedPackages

    try {
      normalizedPackages = this._extractPackagesFromPositionals(
        positionals,
        true,
        jsonPackageParsing
      )
    } catch (error) {
      if (jsonPackageParsing && error && typeof error === 'object') {
        Object.defineProperty(error, 'npqJsonMode', { value: true })
      }
      throw error
    }

    return {
      packages: normalizedPackages,
      registryConfigArgs: this.registryConfigArgs(values),
      installSubcommandExplicit,
      json,
      allowNonInteractiveInstall
    }
  }
}

module.exports.CliParser = CliParser
