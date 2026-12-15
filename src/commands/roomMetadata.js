import OBR from "@owlbear-rodeo/sdk";
import { createScopedMetadataWatchDescriptor } from "../events/metadataWatchDescriptor.js";

export function onMetadataChange(metadataKey) {
  return createScopedMetadataWatchDescriptor({
    integration: "Room",
    scope: "room",
    metadataKey,
  });
}

export async function getMetadata() {
  return OBR.room.getMetadata();
}

export async function getMetadataValue(metadataKey) {
  const metadata = await OBR.room.getMetadata();
  return metadata?.[metadataKey];
}

export async function setMetadataValue(metadataKey, value) {
  await OBR.room.setMetadata({ [metadataKey]: value });
}

export async function updateMetadata(updates) {
  await OBR.room.setMetadata(updates);
}

export async function mergeMetadataValue(metadataKey, value) {
  const current = await getMetadataValue(metadataKey);
  await setMetadataValue(metadataKey, { ...(current || {}), ...(value || {}) });
}

export async function deleteMetadataValue(metadataKey) {
  await OBR.room.setMetadata({ [metadataKey]: undefined });
}

export default {
  onMetadataChange,
  getMetadata,
  getMetadataValue,
  setMetadataValue,
  updateMetadata,
  mergeMetadataValue,
  deleteMetadataValue,
};
