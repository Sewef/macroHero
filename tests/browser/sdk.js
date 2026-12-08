// Browser tests run without an Owlbear room or external side effects.
const noop = async () => {};
const OBR = {
  onReady(callback) { queueMicrotask(callback); },
  player: { getId: async () => 'test-player' },
  room: { id: 'test-room', getMetadata: async () => ({}) },
  broadcast: { sendMessage: noop, onMessage: () => () => {} },
  notification: { show: noop },
  theme: { getTheme: async () => ({ mode: 'DARK' }), onChange: () => () => {} },
  modal: { close: async () => { window.modalClosed = true; } },
  scene: { isReady: async () => true, items: { getItems: async () => [], updateItems: noop } },
};
export default OBR;
export const buildImage = () => { throw new Error('Unexpected image creation'); };
export const buildShape = buildImage;
export const isImage = () => false;
