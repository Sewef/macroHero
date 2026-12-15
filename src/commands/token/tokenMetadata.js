import OBR from "@owlbear-rodeo/sdk";
import { createDebugLogger } from "../../debugMode.js";
import { createTokenMetadataWatchDescriptor } from "../../events/metadataWatchDescriptor.js";

// Debug mode constants
const logger = createDebugLogger("tokenMetadata");


/**
 * Describe a hook that fires whenever one metadata entry changes on a token.
 * HookEngine owns the subscription; calling this helper has no side effects.
 */
export function onMetadataChange(tokenId, metadataKey) {
  return createTokenMetadataWatchDescriptor({
    integration: "Token",
    eventMethod: "onMetadataChange",
    tokenId,
    metadataKey,
    selectorKey: "metadata",
  });
}

/**
 * Get all metadata for a token
 * @param {string} tokenId - Token ID
 * @returns {Promise<Object>} Full metadata object
 */
export async function getMetadata(tokenId) {
  try {
    const items = await OBR.scene.items.getItems([tokenId]);
    if (!items || items.length === 0) {
      logger.warn(`Token ${tokenId} not found`);
      return null;
    }
    return items[0].metadata;
  } catch (error) {
    logger.error(`Error getting metadata for token ${tokenId}:`, error.message);
    return null;
  }
}

/**
 * Get a specific metadata value by key from a token
 * @param {string} tokenId - Token ID
 * @param {string} key - The metadata key
 * @returns {Promise<any>} The metadata value
 */
export async function getMetadataValue(tokenId, key) {
  const metadata = await getMetadata(tokenId);
  if (!metadata) {
    return null;
  }
  return metadata[key];
}

/**
 * Set token metadata for a specific key
 * @param {string} tokenId - Token ID
 * @param {string} key - The metadata key
 * @param {any} value - The value to set
 * @returns {Promise<void>}
 */
export async function setMetadataValue(tokenId, key, value) {
  await OBR.scene.items.updateItems(
    [tokenId],
    (items) => {
      const item = items.find(i => i.id === tokenId);
      if (item) {
        item.metadata[key] = value;
      }
    }
  );
}

/**
 * Update token metadata (merges with existing)
 * @param {string} tokenId - Token ID
 * @param {Object} updates - Object with key-value pairs to update
 * @returns {Promise<void>}
 */
export async function updateMetadata(tokenId, updates) {
  try {
    // Get current item to merge metadata
    const items = await OBR.scene.items.getItems([tokenId]);
    if (!items || items.length === 0) {
      logger.warn(`Token ${tokenId} not found`);
      return;
    }
    
    const currentMetadata = items[0].metadata || {};
    const mergedMetadata = { ...currentMetadata, ...updates };
    
    logger.log(`Updating item ${tokenId} with merged metadata:`, mergedMetadata);
    
    // Use correct OBR signature: filter/items array + update function
    await OBR.scene.items.updateItems(
      [tokenId],
      (items) => {
        const item = items.find(i => i.id === tokenId);
        if (item) {
          item.metadata = mergedMetadata;
        }
      }
    );
  } catch (error) {
    logger.error(`Error updating metadata for token ${tokenId}:`, error);
    throw error;
  }
}

/**
 * Merge metadata with existing values
 * @param {string} tokenId - Token ID
 * @param {string} key - The metadata key
 * @param {Object} value - Object to merge (for nested updates)
 * @returns {Promise<void>}
 */
export async function mergeMetadataValue(tokenId, key, value) {
  const current = await getMetadataValue(tokenId, key);
  const merged = {
    ...current,
    ...value
  };
  await setMetadataValue(tokenId, key, merged);
}

/**
 * Delete a token metadata key
 * @param {string} tokenId - Token ID
 * @param {string} key - The metadata key to delete
 * @returns {Promise<void>}
 */
export async function deleteMetadataValue(tokenId, key) {
  await OBR.scene.items.updateItems(
    [tokenId],
    (items) => {
      const item = items.find(i => i.id === tokenId);
      if (item) {
        delete item.metadata[key];
      }
    }
  );
}

/**
 * Get a specific value by key from metadata (e.g., tracker value by name)
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key (e.g., "com.owl-trackers/trackers")
 * @param {string} itemName - Name of the item to find (e.g., tracker name)
 * @returns {Promise<any|null>} The item value or null if not found
 */
export async function getMetadataItemValue(tokenId, metadataKey, itemName) {
  const items = await getMetadataValue(tokenId, metadataKey);
  if (!Array.isArray(items)) return null;
  const item = items.find(i => i.name === itemName);
  return item ? item.value : null;
}

/**
 * Set a specific value by item name in metadata array
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key (e.g., "com.owl-trackers/trackers")
 * @param {string} itemName - Name of the item to update
 * @param {any} value - The new value
 * @returns {Promise<void>}
 */
export async function setMetadataItemValue(tokenId, metadataKey, itemName, value) {
  try {
    const items = await getMetadataValue(tokenId, metadataKey);
    logger.log(`Current items for ${itemName}:`, items);
    
    if (!Array.isArray(items)) {
      logger.error(`Metadata at ${metadataKey} is not an array on token ${tokenId}`);
      return;
    }
    
    const item = items.find(i => i.name === itemName);
    if (!item) {
      logger.error(`Item "${itemName}" not found in ${metadataKey} on token ${tokenId}`);
      return;
    }
    
    logger.log(`Setting ${itemName} from ${item.value} to ${value}`);
    item.value = value;
    
    const updateObj = { [metadataKey]: items };
    logger.log(`Updating with:`, updateObj);
    
    await updateMetadata(tokenId, updateObj);
    logger.log(`Update complete for ${itemName}`);
  } catch (error) {
    logger.error(`Error setting ${itemName}:`, error);
  }
}

/**
 * Add/increment a value in metadata array (can be negative to subtract)
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key (e.g., "com.owl-trackers/trackers")
 * @param {string} itemName - Name of the item to update
 * @param {number} delta - Amount to add (can be negative)
 * @returns {Promise<void>}
 */
export async function addMetadataItemValue(tokenId, metadataKey, itemName, delta) {
  const currentValue = await getMetadataItemValue(tokenId, metadataKey, itemName);
  if (currentValue === null) {
    logger.warn(`Item "${itemName}" not found in ${metadataKey} on token ${tokenId}`);
    return;
  }
  const newValue = currentValue + delta;
  await setMetadataItemValue(tokenId, metadataKey, itemName, newValue);
}

/**
 * Get a flat metadata property value (for metadata stored as objects, not arrays)
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key (e.g., "com.owlbear-rodeo-bubbles-extension/metadata")
 * @param {string} propertyName - Name of the property (e.g., "health", "armor class")
 * @returns {Promise<any|null>} Property value or null if not found
 */
export async function getMetadataProperty(tokenId, metadataKey, propertyName) {
  try {
    const items = await OBR.scene.items.getItems([tokenId]);
    if (!items || items.length === 0) {
      logger.warn(`[tokenMetadata.getMetadataProperty] Token ${tokenId} not found`);
      return null;
    }
    
    const metadata = items[0].metadata?.[metadataKey];
    if (!metadata) {
      logger.warn(`[tokenMetadata.getMetadataProperty] No metadata found at key "${metadataKey}" on token ${tokenId}`);
      return null;
    }
    
    const value = metadata[propertyName];
    if (value === undefined || value === null) {
      logger.warn(`[tokenMetadata.getMetadataProperty] Property "${propertyName}" not found in "${metadataKey}" on token ${tokenId}`);
      return null;
    }
    
    return value;
  } catch (error) {
    logger.error(`[tokenMetadata.getMetadataProperty] Failed to get property "${propertyName}" from token ${tokenId}:`, error.message);
    return null;
  }
}

/**
 * Set a flat metadata property value (for metadata stored as objects, not arrays)
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key
 * @param {string} propertyName - Name of the property
 * @param {any} value - Value to set
 * @returns {Promise<boolean>} True if successful
 */
export async function setMetadataProperty(tokenId, metadataKey, propertyName, value) {
  try {
    await OBR.scene.items.updateItems([tokenId], (items) => {
      items.forEach(item => {
        if (!item.metadata[metadataKey]) {
          item.metadata[metadataKey] = {};
        }
        item.metadata[metadataKey][propertyName] = value;
      });
    });
    logger.log(`Set "${propertyName}" to ${value} in "${metadataKey}" on token ${tokenId}`);
    return true;
  } catch (error) {
    logger.error(`Failed to set property "${propertyName}" on token ${tokenId}:`, error.message);
    return false;
  }
}

/**
 * Get all flat metadata properties (for metadata stored as objects)
 * @param {string} tokenId - Token ID
 * @param {string} metadataKey - The metadata key
 * @returns {Promise<Object|null>} Object with all properties or null if not found
 */
export async function getMetadataObject(tokenId, metadataKey) {
  try {
    const items = await OBR.scene.items.getItems([tokenId]);
    if (!items || items.length === 0) {
      logger.warn(`[tokenMetadata.getMetadataObject] Token ${tokenId} not found`);
      return null;
    }
    
    const metadata = items[0].metadata?.[metadataKey];
    if (!metadata) {
      logger.warn(`[tokenMetadata.getMetadataObject] No metadata found at key "${metadataKey}" on token ${tokenId}`);
      return null;
    }
    return metadata;
  } catch (error) {
    logger.error(`[tokenMetadata.getMetadataObject] Failed to get metadata from token ${tokenId}:`, error.message);
    return null;
  }
}

export default {
  onMetadataChange,
  getMetadata,
  getMetadataValue,
  setMetadataValue,
  updateMetadata,
  mergeMetadataValue,
  deleteMetadataValue,
  getMetadataItemValue,
  setMetadataItemValue,
  addMetadataItemValue,
  getMetadataProperty,
  setMetadataProperty,
  getMetadataObject
};

