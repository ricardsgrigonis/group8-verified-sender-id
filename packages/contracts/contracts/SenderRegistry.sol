// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title SenderRegistry
 * @notice Shared, permissioned registry for approved alphanumeric SMS Sender IDs.
 * @dev Legal identity evidence, look-alike reviews, appeals and customer account
 *      authentication are off-chain responsibilities. Revoked names stay reserved.
 */
contract SenderRegistry is AccessControl {
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");

    enum Status {
        UNREGISTERED,
        ACTIVE,
        REVOKED
    }

    struct Registration {
        string canonicalSenderId;
        bytes32 organisationId;
        uint64 validUntil;
        Status status;
    }

    mapping(bytes32 => Registration) private _registrations;
    mapping(bytes32 => mapping(bytes32 => bool)) private _approvedAggregators;

    error InvalidRoleAccount();
    error InvalidSenderId();
    error InvalidOrganisationId();
    error InvalidAggregatorId();
    error InvalidValidity();
    error SenderIdAlreadyRegistered(bytes32 senderIdKey);
    error SenderIdNotRegistered(bytes32 senderIdKey);
    error SenderIdNotActive(bytes32 senderIdKey);

    event SenderRegistered(
        bytes32 indexed senderIdKey,
        bytes32 indexed organisationId,
        string canonicalSenderId,
        uint64 validUntil,
        address indexed verifier
    );

    event AggregatorAuthorizationUpdated(
        bytes32 indexed senderIdKey,
        bytes32 indexed aggregatorId,
        bool authorised,
        address indexed verifier
    );

    event SenderRevoked(bytes32 indexed senderIdKey, address indexed verifier);

    constructor(address admin, address verifier) {
        if (admin == address(0) || verifier == address(0)) {
            revert InvalidRoleAccount();
        }
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(VERIFIER_ROLE, verifier);
    }

    /**
     * @notice Return a canonical lowercase Sender ID.
     * @dev MVP format: 3–11 ASCII characters from letters, digits, spaces and
     *      hyphens. At least one letter, alphanumeric endpoints.
     */
    function canonicalize(string memory senderId) public pure returns (string memory) {
        bytes memory input = bytes(senderId);
        uint256 length = input.length;

        if (length < 3 || length > 11) {
            revert InvalidSenderId();
        }

        bytes memory normalized = new bytes(length);
        bool hasLetter = false;

        for (uint256 i = 0; i < length; ++i) {
            uint8 c = uint8(input[i]);

            if (c >= 65 && c <= 90) {
                c += 32;
                hasLetter = true;
            } else if (c >= 97 && c <= 122) {
                hasLetter = true;
            } else if (c >= 48 && c <= 57) {
                // Digits are allowed.
            } else if (c == 32 || c == 45) {
                if (i == 0 || i == length - 1) {
                    revert InvalidSenderId();
                }
            } else {
                revert InvalidSenderId();
            }

            normalized[i] = bytes1(c);
        }

        if (!hasLetter) {
            revert InvalidSenderId();
        }

        return string(normalized);
    }

    /** @notice Always compute the key inside the contract, not in a trusted API. */
    function senderIdKey(string memory senderId) public pure returns (bytes32) {
        return keccak256(bytes(canonicalize(senderId)));
    }

    function registerSender(
        string calldata senderId,
        bytes32 organisationId,
        uint64 validUntil
    ) external onlyRole(VERIFIER_ROLE) {
        if (organisationId == bytes32(0)) {
            revert InvalidOrganisationId();
        }
        if (validUntil <= block.timestamp) {
            revert InvalidValidity();
        }

        string memory canonicalName = canonicalize(senderId);
        bytes32 key = keccak256(bytes(canonicalName));
        if (_registrations[key].status != Status.UNREGISTERED) {
            revert SenderIdAlreadyRegistered(key);
        }

        _registrations[key] = Registration({
            canonicalSenderId: canonicalName,
            organisationId: organisationId,
            validUntil: validUntil,
            status: Status.ACTIVE
        });
        emit SenderRegistered(key, organisationId, canonicalName, validUntil, msg.sender);
    }

    function setAggregatorAuthorization(
        string calldata senderId,
        bytes32 aggregatorId,
        bool authorised
    ) external onlyRole(VERIFIER_ROLE) {
        if (aggregatorId == bytes32(0)) {
            revert InvalidAggregatorId();
        }

        bytes32 key = senderIdKey(senderId);
        if (!_isActive(key)) {
            revert SenderIdNotActive(key);
        }

        _approvedAggregators[key][aggregatorId] = authorised;
        emit AggregatorAuthorizationUpdated(key, aggregatorId, authorised, msg.sender);
    }

    function revokeSender(string calldata senderId) external onlyRole(VERIFIER_ROLE) {
        bytes32 key = senderIdKey(senderId);
        if (_registrations[key].status != Status.ACTIVE) {
            revert SenderIdNotActive(key);
        }
        _registrations[key].status = Status.REVOKED;
        emit SenderRevoked(key, msg.sender);
    }

    function getRegistration(string calldata senderId)
        external
        view
        returns (Registration memory)
    {
        bytes32 key = senderIdKey(senderId);
        Registration memory registration = _registrations[key];
        if (registration.status == Status.UNREGISTERED) {
            revert SenderIdNotRegistered(key);
        }
        return registration;
    }

    /** @notice Effective active status includes expiry without mutating storage. */
    function isActive(string calldata senderId) external view returns (bool) {
        return _isActive(senderIdKey(senderId));
    }

    /**
     * @notice Registry permission lookup, not proof of an authenticated SMS route.
     * @dev Aggregator and client identities must be established independently off-chain.
     */
    function isAggregatorAuthorized(string calldata senderId, bytes32 aggregatorId)
        external
        view
        returns (bool)
    {
        bytes32 key = senderIdKey(senderId);
        return _isActive(key) && _approvedAggregators[key][aggregatorId];
    }

    function _isActive(bytes32 key) internal view returns (bool) {
        Registration storage registration = _registrations[key];
        return registration.status == Status.ACTIVE &&
            registration.validUntil > block.timestamp;
    }
}
