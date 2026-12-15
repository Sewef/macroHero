import OBR from "@owlbear-rodeo/sdk";
import { createDebugLogger } from "../../debugMode.js";
import { createScopedMetadataWatchDescriptor } from "../../events/metadataWatchDescriptor.js";

// Debug mode constants
const logger = createDebugLogger("playerMetadata");

export function onMetadataChange(metadataKey) {
  return createScopedMetadataWatchDescriptor({
    integration: "Player",
    scope: "player",
    metadataKey,
  });
}


/**
 * Get all player metadata
 * @returns {Promise<Object>} Full metadata object
 */
export async function getMetadata() {
  return await OBR.player.getMetadata();
}

/**
 * Get a specific metadata value by key
 * @param {string} key - The metadata key (e.g., "com.sewef.macrohero/metadata")
 * @returns {Promise<any>} The metadata value
 */
export async function getMetadataValue(key) {
  const metadata = await OBR.player.getMetadata();
  return metadata[key];
}

/**
 * Set player metadata for a specific key
 * @param {string} key - The metadata key
 * @param {any} value - The value to set
 * @returns {Promise<void>}
 */
export async function setMetadataValue(key, value) {
  await OBR.player.setMetadata({ [key]: value });
}

/**
 * Update player metadata (merges with existing)
 * @param {Object} updates - Object with key-value pairs to update
 * @returns {Promise<void>}
 */
export async function updateMetadata(updates) {
  await OBR.player.setMetadata(updates);
}

/**
 * Merge metadata with existing values
 * @param {string} key - The metadata key
 * @param {Object} value - Object to merge (for nested updates)
 * @returns {Promise<void>}
 */
export async function mergeMetadataValue(key, value) {
  const current = await getMetadataValue(key);
  const merged = {
    ...current,
    ...value
  };
  await setMetadataValue(key, merged);
}

/**
 * Delete a metadata key
 * @param {string} key - The metadata key to delete
 * @returns {Promise<void>}
 */
export async function deleteMetadataValue(key) {
  await OBR.player.setMetadata({ [key]: undefined });
}

/**
 * Get player ID
 * @returns {Promise<string>} Player ID
 */
export async function getId() {
  return await OBR.player.getId();
}

/**
 * Get player name
 * @returns {Promise<string>} Player name
 */
export async function getName() {
  return await OBR.player.getName();
}

/**
 * Get player role (GM or PLAYER)
 * @returns {Promise<string>} Player role
 */
export async function getRole() {
  return await OBR.player.getRole();
}

/**
 * Check if player has a specific permission
 * @param {string} permission - Permission to check
 * @returns {Promise<boolean>} Whether player has permission
 */
export async function hasPermission(permission) {
  return await OBR.player.hasPermission(permission);
}

