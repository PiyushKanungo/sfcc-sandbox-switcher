/**
 * @dw-json-manager/core — everything the CLI and the VS Code extension share.
 *
 * The front ends own presentation and platform APIs; this package owns the rules:
 * which file is authoritative, how it is rewritten without damage, what a sandbox list
 * means, and how credentials are addressed.
 */

export {
  applyDwJsonPatch,
  locateDwJson,
  parseDwJson,
  patchDwJson,
  readDwJson,
  writeDwJson,
  type DwJson,
  type DwJsonFile,
  type DwJsonPatch,
  type LocateResult,
} from './dwjson';

export {
  configProblems,
  preparePasswordUpdate,
  prepareSwitch,
  readConfigEntries,
  readTargets,
  readTopLevel,
  readTopLevelOnly,
  removeConfigPasswords,
  switchDwJson,
  updateDwJsonPassword,
  type ConfigEntry,
  type DwJsonTargets,
  type PreparedSwitch,
  type SwitchPatch,
  type ToolTarget,
} from './dwjson-targets';

export {
  businessManagerUrl,
  isStorefrontUrl,
  logsUrl,
  normalizeHostname,
  normalizeStorefrontAlias,
  shortenHostname,
  storefrontUrl,
} from './hostname';

export {
  addLocalExclude,
  checkGitExposure,
  localExcludePath,
  type DwJsonExposure,
} from './git-exposure';

export {
  addSandbox,
  removeSandbox,
  setSharedStorefronts,
  updateSandbox,
  type SandboxChanges,
  type SandboxInput,
} from './sandbox-file';

export {
  CONFIG_DIR_ENV_VAR,
  loadSandboxListFile,
  loadSandboxes,
  projectSandboxListPath,
  resolveActive,
  sandboxLabel,
  serializeStorefronts,
  storefrontAddress,
  storefrontLabel,
  userConfigDir,
  userSandboxListPath,
  type LoadSandboxesOptions,
  type Sandbox,
  type SandboxList,
  type SandboxListProblem,
  type Storefront,
} from './sandboxes';

export {
  CREDENTIAL_SERVICE,
  MemoryCredentialStore,
  credentialAccount,
  type CredentialAccount,
  type CredentialStore,
} from './credentials/types';

export {
  FileCredentialStore,
  INSECURE_STORE_WARNING,
  type FileCredentialStoreOptions,
} from './credentials/file-store';
