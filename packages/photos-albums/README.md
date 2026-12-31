# @starkeep/photos-albums

The rules of Photos' albums, shared by web Photos and Photos on the phone.

## Why this is a package

An album made on the phone must be the album web Photos would make, and the
two must agree on every rule a member can see: which ids name an album, how
long a title may be, which records belong, which photo is the cover, and how
many albums one photo may join. Web Photos writes albums through its server
routes and the phone writes them into its own database, so the writes differ.
The rules do not, so both import them from here.

## What is in here

- The album id format, `newAlbumId` and `isAlbumId`.
- `normalizeAlbumTitle` and `ALBUM_TITLE_MAX`.
- `albumIdsOf`, which reads an original's albums off Photos' `album` labels.
- `albumsFromRows`, which reads the live albums out of Photos' `albums` table.
- `coverOf`, the chosen cover while it is still a member, else the newest member.
- `linkPhotoOf`, the photo that chats show for an album's public link.
- `ALBUMS_PER_PHOTO_MAX`, the platform's cap on one key's values on one record.
- `sortAlbums` and `searchAlbums`, for the phone's album picker.
- `mainAddress`, the check of the address that the cloud names for its public links.
