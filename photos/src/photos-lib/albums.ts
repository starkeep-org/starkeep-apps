/**
 * Albums: the rules web Photos shares with Photos on the phone.
 *
 * The rules live in `@starkeep/photos-albums`, so an album made on either
 * surface follows one set of them. See that package's README.
 */

export {
  ALBUM_TITLE_MAX,
  albumIdsOf,
  albumsFromRows,
  chunk,
  coverOf,
  isAlbumId,
  isDeletedAlbumRow,
  mainAddress,
  MEMBERS_PER_REQUEST,
  newAlbumId,
  normalizeAlbumTitle,
  type Album,
  type AlbumRow,
} from "@starkeep/photos-albums";
