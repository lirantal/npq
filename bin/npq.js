#!/usr/bin/env node
'use strict'

const util = require('node:util')

// Require minimum node version or bail out
const cliSupport = require('../lib/helpers/cliSupportHandler')
cliSupport.isEnvSupport() || cliSupport.noSupportError(true)

const { getProjectPackages } = require('../lib/helpers/sourcePackages')
const { CliParser } = require('../lib/cli')
const pkgMgr = require('../lib/packageManager')
const Marshall = require('../lib/marshall')
const cliPrompt = require('../lib/helpers/cliPrompt.js')
const { reportResults } = require('../lib/helpers/reportResults')
const { Spinner } = require('../lib/helpers/cliSpinner')
const { promiseThrottleHelper } = require('../lib/helpers/promiseThrottler')
const { createJsonOutput } = require('../lib/helpers/jsonOutput')
const { runJsonCli, writeInvalidJsonInvocation } = require('../lib/jsonCli')
const { isCodingAgentEnvironment } = require('../lib/helpers/codingAgentEnvironment')
const {
  getInstallAction,
  createNonInteractiveInstallError
} = require('../lib/helpers/installPolicy')
const RegistryConfig = require('../lib/helpers/registryConfig')
const RegistryClient = require('../lib/helpers/registryClient')

const debug = util.debuglog('npq')

const jsonRequested = process.argv.slice(2).includes('--json') || isCodingAgentEnvironment()
const jsonOutput = jsonRequested ? createJsonOutput() : null
let cliArgs

try {
  cliArgs = CliParser.parseArgsFull()
} catch (error) {
  if (!jsonRequested) throw error
  writeInvalidJsonInvocation(jsonOutput)
  process.exitCode = 2
}

if (cliArgs && cliArgs.json) {
  runJsonCli(cliArgs, { output: jsonOutput })
} else if (cliArgs) {
  const auditOnly = cliArgs.dryRun || !cliArgs.installSubcommandExplicit
  const isInteractive = cliSupport.isInteractiveTerminal()
  const spinner = isInteractive && !cliArgs.plain ? new Spinner({ text: 'Initiating...' }) : null

  if (spinner) {
    spinner.start()
  }

  let registryClient

  Promise.resolve()
    .then(() => RegistryConfig.load({ argv: cliArgs.registryConfigArgs || [] }))
    .then((registryConfig) => {
      registryClient = new RegistryClient(registryConfig)
    })
    .then(() => {
      if (cliArgs.packages.length === 0) {
        debug('\nNo packages specified, using project packages from package.json')
        return getProjectPackages()
      }

      return cliArgs.packages
    })
    .then((packages) => {
      if (packages.error) {
        console.log()
        CliParser.exit({
          errorCode: packages.error.code || -1,
          message: packages.message,
          spinner
        })
      }

      const marshall = new Marshall({
        pkgs: packages,
        registryClient,
        progressManager: spinner,
        promiseThrottleHelper
      })

      return marshall.process()
    })
    .then((marshallResults) => {
      if (spinner) {
        spinner.stop()
      }

      const results = reportResults(marshallResults, { plain: cliArgs.plain })
      if (
        results &&
        Object.hasOwn(results, 'countErrors') &&
        Object.hasOwn(results, 'countWarnings')
      ) {
        const { countErrors, countWarnings, countNotEvaluated = 0, useRichFormatting } = results
        const hasFindings = countErrors > 0 || countWarnings > 0
        const hasReportableResults = hasFindings || countNotEvaluated > 0

        if (hasReportableResults) {
          console.log()
          console.log(hasFindings ? 'Packages with issues found:' : 'Package checks not evaluated:')

          if (useRichFormatting) {
            console.log(results.resultsForPrettyPrint)
            console.log(results.summaryForPrettyPrint)
          } else {
            console.log(results.resultsForPlainTextPrint)
            console.log(results.summaryForPlainTextPrint)
          }
        }

        return {
          anyIssues: hasFindings,
          countErrors,
          countWarnings,
          countNotEvaluated
        }
      }
      return undefined
    })
    .then((result) => {
      if (auditOnly) {
        const auditFailed = result && (result.countErrors > 0 || result.countWarnings > 0)
        CliParser.exit({
          errorCode: auditFailed ? 1 : 0,
          spinner
        })
        return undefined
      }

      const action = getInstallAction({
        countErrors: result?.countErrors || 0,
        countWarnings: result?.countWarnings || 0,
        isInteractive,
        disableAutoContinue: cliArgs.disableAutoContinue,
        allowNonInteractiveInstall: cliArgs.allowNonInteractiveInstall
      })

      if (action === 'reject') {
        throw createNonInteractiveInstallError()
      }

      if (action === 'prompt') {
        return cliPrompt.prompt({
          name: 'install',
          message: 'Continue install ?',
          default: false
        })
      }

      if (action === 'countdown') {
        return cliPrompt.autoContinue({
          name: 'install',
          message: 'Auto-continue with install in... ',
          timeInSeconds: 15
        })
      }

      return { install: true }
    })
    .then((status) => {
      if (status?.install === false) return CliParser.exitAfterOutput(0)

      if (
        status &&
        Object.prototype.hasOwnProperty.call(status, 'install') &&
        status.install === true
      ) {
        return pkgMgr.process(cliArgs.packageManager)
      }
    })
    .then((exitCode) => {
      if (typeof exitCode === 'number') {
        process.exitCode = exitCode
      }
    })
    .catch((error) => {
      // Ensure errorCode is always a number
      let errorCode = -1
      if (typeof error.code === 'number') {
        errorCode = error.code
      } else if (typeof error.exitCode === 'number') {
        errorCode = error.exitCode
      } else if (error.code === 'ABORT_ERR') {
        errorCode = 1
      } else if (error.code === 'USER_ABORT') {
        errorCode = error.exitCode || 1
      }

      CliParser.exit({
        errorCode,
        message: error.message || 'An error occurred',
        spinner
      })
    })

  // attach event handler for CTRL+C
  process.on('SIGINT', () => {
    CliParser.exit({
      errorCode: 0,
      spinner
    })
  })
}
