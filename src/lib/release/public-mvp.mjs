/** Third-party account connections stay unavailable until the public rollout is explicitly enabled. */
export function arePublicConnectorsEnabled(env = process.env) {
  return env.PUBLIC_MVP_CONNECTORS_ENABLED === "true";
}
