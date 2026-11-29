export interface Asset {
  id: string;
  name: string;
  mime: string;
}

export interface AssetRepository {
  add(asset: Asset): void;
  find(id: string): Asset | undefined;
}

export interface MediaStore {
  put(id: string, content: Uint8Array): void;
  get(id: string): Uint8Array;
}

export function saveAsset(index: AssetRepository, media: MediaStore, asset: Asset, content: Uint8Array) {
  media.put(asset.id, content);
  index.add(asset);
}

export function readAsset(index: AssetRepository, media: MediaStore, id: string) {
  const asset = index.find(id);
  return asset && { ...asset, content: media.get(id) };
}
