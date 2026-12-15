/**
 * Integrations Manager
 * Centralized management of all integrations (GSheets, Local, etc.)
 */

import LocalIntegration from "./Local.js";
import { MacroHero } from './MacroHero.js';
import * as ConditionMarkers from "./ConditionMarkers.js";
import * as OwlTrackers from "./OwlTrackers.js";
import * as StatBubbles from "./StatBubbles.js";
import * as ColoredRings from "./ColoredRings.js";
import * as JustDices from "./JustDices.js";
import * as DicePlus from "./DicePlus.js";
import * as PrettySordid from "./PrettySordid.js";
import * as playerMetadata from "../player/playerMetadata.js";
import * as sceneMetadata from "../scene/sceneMetadata.js";
import tokenMetadata from "../token/tokenMetadata.js";
import * as roomMetadata from "../roomMetadata.js";
import * as Broadcast from "./Broadcast.js";
import * as tokenAttachments from "../token/tokenAttachments.js";
import * as sceneHelpers from "../scene/sceneHelpers.js";
import * as tokenHelpers from "../token/tokenHelpers.js";
import * as GoogleSheets from "./GoogleSheets.js";
import * as Weather from "./Weather.js";
import * as Aurora from "./Aurora.js";
import * as Embers from "./Embers.js";
import * as Announcement from "./Announcement.js";
import * as Auras from "./Auras.js";
import { Owlbear, NOTIFICATION_VARIANT } from "../shared/sdkHelpers.js";
import { createDebugLogger } from "../../debugMode.js";

// Debug mode constants
const logger = createDebugLogger("Manager");


class IntegrationsManager {
  constructor() {
    this.googleSheetsClient = null;
    this.local = new LocalIntegration();
    logger.log("Initialized");
  }

  /**
   * Initialize Google Sheets integration
   * @param {Object} config - { apiKey }
   */
  initializeGoogleSheets(config) {
    if (!config?.apiKey) {
      logger.warn("Google Sheets config missing apiKey");
      return;
    }
    
    this.googleSheetsClient = GoogleSheets.initializeGoogleSheets({
      apiKey: config.apiKey,
    });
    logger.log("Google Sheets client initialized");
  }

  /**
   * Wrap an async function to ensure it's properly awaitable
   * @param {Function} fn - The function to wrap
   * @returns {Function} Wrapped function that always returns a promise
   */
  wrapAsync(fn) {
    return async (...args) => {
      try {
        let result = fn(...args);
        result = result instanceof Promise ? await result : result;
        
        // Fix floating-point precision issues for numeric results
        if (typeof result === 'number' && !Number.isInteger(result)) {
          // Round to 10 decimal places to eliminate floating-point errors
          // while preserving intentional decimal values
          result = Math.round(result * 1e10) / 1e10;
        }
        
        return result;
      } catch (error) {
        logger.error('[IntegrationsManager] Error in async function:', error);
        return null;
      }
    };
  }

  /**
   * Get all integrations as context for expression evaluation
   * All async methods are wrapped to ensure proper promise handling
   * @returns {Object} Context object with all integrations
   */
  getContext() {
    const self = this;
    return {
      MacroHero,
      // Google Sheets integration (read-only - API keys don't support writes)
      GoogleSheets: {
        getValue: this.wrapAsync(async (sheetId, sheetName, range) => {
          if (!self.googleSheetsClient) return null;
          return await GoogleSheets.getValue(self.googleSheetsClient, sheetId, sheetName, range);
        }),
        getValues: this.wrapAsync(async (sheetId, sheetName, ranges) => {
          if (!self.googleSheetsClient) return {};
          return await GoogleSheets.getValues(self.googleSheetsClient, sheetId, sheetName, ranges);
        }),
        getRange: this.wrapAsync(async (sheetId, sheetName, range) => {
          if (!self.googleSheetsClient) return null;
          return await GoogleSheets.getRange(self.googleSheetsClient, sheetId, sheetName, range);
        }),
      },
      // Local storage integration
      Local: {
        value: (key, defaultValue) => self.local.value(key, defaultValue),
        set: (key, value) => self.local.set(key, value),
        clear: () => self.local.clear(),
        keys: () => self.local.keys(),
      },
      // Conditions Markers integration (all async)
      ConditionMarkers: {
        getConditions: this.wrapAsync((tokenId) => ConditionMarkers.getConditions(tokenId)),
        getValue: this.wrapAsync((tokenId, conditionName) => ConditionMarkers.getValue(tokenId, conditionName)),
        hasCondition: this.wrapAsync((tokenId, conditionName) => ConditionMarkers.hasCondition(tokenId, conditionName)),
        addCondition: this.wrapAsync((tokenId, conditionName, options) => ConditionMarkers.addCondition(tokenId, conditionName, options)),
        removeCondition: this.wrapAsync((tokenId, conditionName) => ConditionMarkers.removeCondition(tokenId, conditionName)),
        toggleCondition: this.wrapAsync((tokenId, conditionName) => ConditionMarkers.toggleCondition(tokenId, conditionName)),
        clearAllConditions: this.wrapAsync((tokenId) => ConditionMarkers.clearAllConditions(tokenId)),
      },
      // Owl Trackers integration (all async)
      OwlTrackers: {
        onChange: (tokenId, trackerName) => OwlTrackers.onChange(tokenId, trackerName),
        getValue: this.wrapAsync((tokenId, trackerName) => OwlTrackers.getValue(tokenId, trackerName)),
        getMax: this.wrapAsync((tokenId, trackerName) => OwlTrackers.getMax(tokenId, trackerName)),
        setValue: this.wrapAsync((tokenId, trackerName, value) => OwlTrackers.setValue(tokenId, trackerName, value)),
        addValue: this.wrapAsync((tokenId, trackerName, delta) => OwlTrackers.addValue(tokenId, trackerName, delta)),
        addTracker: this.wrapAsync((tokenId, trackerConfig) => OwlTrackers.addTracker(tokenId, trackerConfig)),
        removeTracker: this.wrapAsync((tokenId, trackerIdentifier) => OwlTrackers.removeTracker(tokenId, trackerIdentifier)),
      },
      // StatBubbles integration (all async)
      StatBubbles: {
        getValue: this.wrapAsync((tokenId, statName) => StatBubbles.getValue(tokenId, statName)),
        setValue: this.wrapAsync((tokenId, statName, value) => StatBubbles.setValue(tokenId, statName, value)),
        addValue: this.wrapAsync((tokenId, statName, amount) => StatBubbles.addValue(tokenId, statName, amount)),
        getAllStats: this.wrapAsync((tokenId) => StatBubbles.getAllStats(tokenId)),
        getHealthPercentage: this.wrapAsync((tokenId) => StatBubbles.getHealthPercentage(tokenId)),
        heal: this.wrapAsync((tokenId, amount) => StatBubbles.heal(tokenId, amount)),
        damage: this.wrapAsync((tokenId, amount) => StatBubbles.damage(tokenId, amount)),
      },
      // ColoredRings integration (all async)
      ColoredRings: {
        getRings: this.wrapAsync((tokenId) => ColoredRings.getRings(tokenId)),
        hasRing: this.wrapAsync((tokenId, color) => ColoredRings.hasRing(tokenId, color)),
        addRing: this.wrapAsync((tokenId, color) => ColoredRings.addRing(tokenId, color)),
        removeRing: this.wrapAsync((tokenId, color) => ColoredRings.removeRing(tokenId, color)),
      },
      // JustDices integration (all async)
      JustDices: {
        roll: this.wrapAsync((expression, hiddenOrOptions) => JustDices.roll(expression, hiddenOrOptions)),
        getRollObject: this.wrapAsync((expression, hiddenOrOptions) => JustDices.getRollObject(expression, hiddenOrOptions)),
        rollSilent: this.wrapAsync((expression, hidden) => JustDices.rollSilent(expression, hidden)),
        getRollObjectSilent: this.wrapAsync((expression, hidden) => JustDices.getRollObjectSilent(expression, hidden)),
      },
      // DicePlus integration (all async - advanced dice notation)
      DicePlus: {
        isReady: this.wrapAsync((timeoutMs) => DicePlus.isReady(timeoutMs)),
        roll: this.wrapAsync((diceNotation, options) => DicePlus.roll(diceNotation, options)),
        rollTotal: this.wrapAsync((diceNotation, options) => DicePlus.rollTotal(diceNotation, options)),
        rollSecret: this.wrapAsync((diceNotation, visibility, options) => DicePlus.rollSecret(diceNotation, visibility, options)),
        getRollObject: this.wrapAsync((diceNotation, options) => DicePlus.getRollObject(diceNotation, options)),
      },
      // PrettySordid (initiative helper)
      PrettySordid: {
        onTurn: (itemOrId) => PrettySordid.onTurn(itemOrId),
        onTurnEnd: (itemOrId) => PrettySordid.onTurnEnd(itemOrId),
        onTurnChange: () => PrettySordid.onTurnChange(),
        onRoundChange: () => PrettySordid.onRoundChange(),
        hasInitiative: this.wrapAsync((itemOrId) => PrettySordid.hasInitiative(itemOrId)),
        getInitiative: this.wrapAsync((itemOrId) => PrettySordid.getInitiative(itemOrId)),
        isActiveTurn: this.wrapAsync((itemOrId) => PrettySordid.isActiveTurn(itemOrId)),
        setInitiative: this.wrapAsync((itemOrId, count) => PrettySordid.setInitiative(itemOrId, count)),
        removeInitiative: this.wrapAsync((itemOrId) => PrettySordid.removeInitiative(itemOrId)),
      },
      // Weather integration (all async)
      Weather: {
        setWeather: this.wrapAsync((mapId, config) => Weather.setWeather(mapId, config)),
        removeWeather: this.wrapAsync((mapId) => Weather.removeWeather(mapId)),
        getWeather: this.wrapAsync((mapId) => Weather.getWeather(mapId)),
        hasWeather: this.wrapAsync((mapId) => Weather.hasWeather(mapId)),
        updateWeather: this.wrapAsync((mapId, updates) => Weather.updateWeather(mapId, updates)),
      },
      // Aurora integration (time-of-day lighting - all async)
      Aurora: {
        setAurora: this.wrapAsync((mapId, config) => Aurora.setAurora(mapId, config)),
        removeAurora: this.wrapAsync((mapId) => Aurora.removeAurora(mapId)),
        getAurora: this.wrapAsync((mapId) => Aurora.getAurora(mapId)),
        hasAurora: this.wrapAsync((mapId) => Aurora.hasAurora(mapId)),
        updateAurora: this.wrapAsync((mapId, updates) => Aurora.updateAurora(mapId, updates)),
        getPresets: () => Aurora.getPresets(),
      },
      // Embers integration (spell visual effects - fluent API)
      Embers: {
        sequence: () => Embers.sequence(),
        castProjectile: this.wrapAsync((effectId, casterId, targetIds, config) => Embers.castProjectile(effectId, casterId, targetIds, config)),
        castAOE: this.wrapAsync((effectId, tokenIds, config) => Embers.castAOE(effectId, tokenIds, config)),
        castCone: this.wrapAsync((effectId, casterId, targetId, config) => Embers.castCone(effectId, casterId, targetId, config)),
        sendInstructions: this.wrapAsync((instructions, options) => Embers.sendInstructions(instructions, options)),
      },
      // Announcement integration (room-level announcements - all async)
      Announcement: {
        setAnnouncement: this.wrapAsync((content, active) => Announcement.setAnnouncement(content, active)),
        getAnnouncement: this.wrapAsync(() => Announcement.getAnnouncement()),
        removeAnnouncementMetadata: this.wrapAsync(() => Announcement.removeAnnouncementMetadata()),
        updateAnnouncement: this.wrapAsync((updates) => Announcement.updateAnnouncement(updates)),
        toggleAnnouncement: this.wrapAsync(() => Announcement.toggleAnnouncement()),
        showAnnouncement: this.wrapAsync(() => Announcement.showAnnouncement()),
        hideAnnouncement: this.wrapAsync(() => Announcement.hideAnnouncement()),
        updateContent: this.wrapAsync((content) => Announcement.updateContent(content)),
      },
      // Auras integration (aura management - all async)
      Auras: {
        hasAura: this.wrapAsync((itemId) => Auras.hasAura(itemId)),
        getAuras: this.wrapAsync((itemId) => Auras.getAuras(itemId)),
        addAura: this.wrapAsync((itemId, config) => Auras.addAura(itemId, config)),
        removeAura: this.wrapAsync((itemId) => Auras.removeAura(itemId)),
      },
      Broadcast: {
        onMessage: channel => Broadcast.onMessage(channel),
      },
      // Token — namespaced helpers (getters, creators, setters)
      Token: {
        ...tokenMetadata,
        getAttachments: tokenAttachments.getAttachments,
        getAttachmentsByType: tokenAttachments.getAttachmentsByType,
        getAttachmentsByName: tokenAttachments.getAttachmentsByName,
        getAttachmentsWithMetadata: tokenAttachments.getAttachmentsWithMetadata,
        findAttachment: tokenAttachments.findAttachment,
        setAttachmentVisible: tokenAttachments.setAttachmentVisible,
        setAttachmentsVisible: tokenAttachments.setAttachmentsVisible,
        getConditionMarkerAttachments: tokenAttachments.getConditionMarkerAttachments,
        getTrackerAttachments: tokenAttachments.getTrackerAttachments,
        getTracker: tokenAttachments.getTracker,
        getTrackerValues: tokenAttachments.getTrackerValues,
        getLabel: tokenAttachments.getLabel,
        getAttachmentsGroupedByType: tokenAttachments.getAttachmentsGroupedByType,
        // Getters
        getSelected:    this.wrapAsync(() => tokenHelpers.getSelectedTokenId()),
        getSelectedAll: this.wrapAsync(() => tokenHelpers.getSelectedTokensIds()),
        getPosition:    this.wrapAsync((tokenId) => tokenHelpers.getTokenPosition(tokenId)),
        getSize:        this.wrapAsync((tokenId) => tokenHelpers.getTokenSize(tokenId)),
        getClosest:     this.wrapAsync((tokenId, filter) => tokenHelpers.getClosestTokenId(tokenId, filter)),
        // Creators
        create:         this.wrapAsync((params) => tokenHelpers.createToken(params)),
        createMany:     this.wrapAsync((tokensParams) => tokenHelpers.createTokens(tokensParams)),
        // Setters
        setVisible:     this.wrapAsync((itemIds, visible) => tokenHelpers.setItemsVisible(itemIds, visible)),
        setLocked:      this.wrapAsync((itemIds, locked) => tokenHelpers.setItemsLocked(itemIds, locked)),
        setImage:       this.wrapAsync((itemIds, url, mime) => tokenHelpers.setItemsImage(itemIds, url, mime)),
        setName:        this.wrapAsync((itemIds, name) => tokenHelpers.setItemsName(itemIds, name)),
        setLabel:       this.wrapAsync((itemIds, label) => tokenHelpers.setItemsLabel(itemIds, label)),
        setLayer:       this.wrapAsync((itemIds, layer) => tokenHelpers.setItemsLayer(itemIds, layer)),
        setPosition:    this.wrapAsync((itemIds, position, gridPosition) => tokenHelpers.setItemsPosition(itemIds, position, gridPosition)),
        setScale:       this.wrapAsync((itemIds, scale) => tokenHelpers.setItemsScale(itemIds, scale)),
        setRotation:    this.wrapAsync((itemIds, rotation) => tokenHelpers.setItemsRotation(itemIds, rotation)),
        setMetadata:    this.wrapAsync((itemIds, metadata) => tokenHelpers.setItemsMetadata(itemIds, metadata)),
      },
      // Scene — namespaced helpers
      Scene: {
        getMetadata: sceneMetadata.getMetadata,
        getMetadataValue: sceneMetadata.getMetadataValue,
        setMetadataValue: sceneMetadata.setMetadataValue,
        updateMetadata: sceneMetadata.updateMetadata,
        mergeMetadataValue: sceneMetadata.mergeMetadataValue,
        deleteMetadataValue: sceneMetadata.deleteMetadataValue,
        subscribeMetadataChanges: sceneMetadata.subscribeMetadataChanges,
        getId: sceneMetadata.getId,
        getTokens: sceneMetadata.getTokens,
        getItem: sceneMetadata.getItem,
        updateItem: sceneMetadata.updateItem,
        onMetadataChange: metadataKey => sceneMetadata.onMetadataChange(metadataKey),
        getMapIdFromToken: this.wrapAsync((tokenId) => sceneHelpers.getMapIdFromToken(tokenId)),
      },
      Room: {
        getMetadata: roomMetadata.getMetadata,
        getMetadataValue: roomMetadata.getMetadataValue,
        setMetadataValue: roomMetadata.setMetadataValue,
        updateMetadata: roomMetadata.updateMetadata,
        mergeMetadataValue: roomMetadata.mergeMetadataValue,
        deleteMetadataValue: roomMetadata.deleteMetadataValue,
        onMetadataChange: metadataKey => roomMetadata.onMetadataChange(metadataKey),
      },
      Player: {
        getMetadata: playerMetadata.getMetadata,
        getMetadataValue: playerMetadata.getMetadataValue,
        setMetadataValue: playerMetadata.setMetadataValue,
        updateMetadata: playerMetadata.updateMetadata,
        mergeMetadataValue: playerMetadata.mergeMetadataValue,
        deleteMetadataValue: playerMetadata.deleteMetadataValue,
        getId: playerMetadata.getId,
        getName: playerMetadata.getName,
        getRole: playerMetadata.getRole,
        hasPermission: playerMetadata.hasPermission,
        onMetadataChange: metadataKey => playerMetadata.onMetadataChange(metadataKey),
      },
      // Full OBR SDK proxy — Owlbear.anything maps to OBR.anything
      // Augmented: Owlbear.notification.{success,warning,error,info}, Owlbear.image.*
      Owlbear,
      NOTIFICATION_VARIANT,
    };
  }
}

// Create singleton instance
const manager = new IntegrationsManager();

/**
 * Initialize integrations with configuration
 * @param {Object} config - Configuration object with gsheet settings (apiKey, sheetId)
 */
export function initializeIntegrations(config) {
  // config can be the gsheet config directly (apiKey) or wrapped in {gsheet: {...}}
  const gsheetConfig = config?.gsheet || config;
  
  if (gsheetConfig?.apiKey) {
    manager.initializeGoogleSheets(gsheetConfig);
  } else if (config) {
    // Only warn if config was actually provided but incomplete
    logger.warn("GSheets config incomplete or missing");
  }
}

/**
 * Get the integrations context for expressions
 * @returns {Object} Context object
 */
export function getIntegrationsContext() {
  return manager.getContext();
}

/**
 * Get a specific integration
 * @param {string} name - Integration name (gsheet, local)
 * @returns {Object} Integration instance
 */
export function getIntegration(name) {
  return manager[name];
}

export default manager;

