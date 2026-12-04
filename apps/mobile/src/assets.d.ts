/** Bundled sound files resolve to an asset id for expo-audio and expo-notifications. */
declare module '*.wav' {
  const asset: number;
  export default asset;
}

/** Bundled images (the SampForce logo) resolve to an asset id for <Image source>. */
declare module '*.png' {
  const asset: number;
  export default asset;
}
