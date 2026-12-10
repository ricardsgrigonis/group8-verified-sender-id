/**
 * The SenderRegistry contract interface, as ethers human-readable fragments.
 *
 * Services that talk to the deployed registry (the sync worker, the SMS
 * fixture tools and the NestJS API) share this one declaration, so none of
 * them has to read Hardhat's compiled artifact at runtime. Only deployment
 * needs the artifact, for the bytecode.
 *
 * Parameter names matter: callers read decoded values by name, for example
 * `args.senderIdKey`.
 *
 * packages/contracts/test/SenderRegistryAbi.ts fails if this list and the
 * compiled contract differ, so change both together. This module has no
 * dependencies; pass the list to `new Interface(...)` or `new Contract(...)`.
 */
export const SENDER_REGISTRY_ABI = Object.freeze([
  "constructor(address admin, address verifier)",

  // Registry
  "function VERIFIER_ROLE() view returns (bytes32)",
  "function canonicalize(string senderId) pure returns (string)",
  "function senderIdKey(string senderId) pure returns (bytes32)",
  "function registerSender(string senderId, bytes32 organisationId, uint64 validUntil)",
  "function setAggregatorAuthorization(string senderId, bytes32 aggregatorId, bool authorised)",
  "function revokeSender(string senderId)",
  "function getRegistration(string senderId) view returns ((string canonicalSenderId, bytes32 organisationId, uint64 validUntil, uint8 status))",
  "function isActive(string senderId) view returns (bool)",
  "function isAggregatorAuthorized(string senderId, bytes32 aggregatorId) view returns (bool)",

  "event SenderRegistered(bytes32 indexed senderIdKey, bytes32 indexed organisationId, string canonicalSenderId, uint64 validUntil, address indexed verifier)",
  "event AggregatorAuthorizationUpdated(bytes32 indexed senderIdKey, bytes32 indexed aggregatorId, bool authorised, address indexed verifier)",
  "event SenderRevoked(bytes32 indexed senderIdKey, address indexed verifier)",

  "error InvalidRoleAccount()",
  "error InvalidSenderId()",
  "error InvalidOrganisationId()",
  "error InvalidAggregatorId()",
  "error InvalidValidity()",
  "error SenderIdAlreadyRegistered(bytes32 senderIdKey)",
  "error SenderIdNotRegistered(bytes32 senderIdKey)",
  "error SenderIdNotActive(bytes32 senderIdKey)",

  // Inherited from OpenZeppelin AccessControl
  "function DEFAULT_ADMIN_ROLE() view returns (bytes32)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "function getRoleAdmin(bytes32 role) view returns (bytes32)",
  "function grantRole(bytes32 role, address account)",
  "function revokeRole(bytes32 role, address account)",
  "function renounceRole(bytes32 role, address callerConfirmation)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",

  "event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleAdminChanged(bytes32 indexed role, bytes32 indexed previousAdminRole, bytes32 indexed newAdminRole)",

  "error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)",
  "error AccessControlBadConfirmation()",
]);
