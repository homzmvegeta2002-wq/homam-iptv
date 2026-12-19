// Playback service (Phase 5 live, Phase 6 generalised to VOD) — the
// only bridge between the Xtream session and the playback engine.
// Filename/export names keep the Phase 5 `Live` naming for churn
// safety; the service is content-type agnostic (live + vod today,
// series-episode in Phase 7 via openSource).
//
// Responsibilities:
//   - Owns ONE PlaybackController + ONE media adapter for the app's
//     lifetime (reused across player visits; stopped, not torn down,
//     on exit so re-entry is cheap and listener counts stay constant).
//   - Supplies credentials to the resolver from the session at resolve
//     time (never stored here beyond the controller's active session).
//   - Subscribes to session invalidation (logout / auth reset) so
//     playback is stopped and poisoned immediately.
// Views receive only {openChannel, stop, controller, adapter} — they
// never see credentials or resolved URLs.

import { createPlaybackController } from './playback-controller.js';
import { createXtreamSourceResolver } from './playback-source.js';
import { createPlaybackError, PlaybackErrorCode, isPlaybackError } from './playback-errors.js';

export function createLivePlaybackService({ session, adapter, resolver = null, credentialsProvider = null } = {}) {
  if (!session || typeof session.getState !== 'function') {
    throw createPlaybackError(PlaybackErrorCode.VALIDATION);
  }
  if (!adapter) {
    throw createPlaybackError(PlaybackErrorCode.VALIDATION);
  }

  const controller = createPlaybackController({
    adapter,
    resolver: resolver ?? createXtreamSourceResolver(),
    credentialsProvider:
      credentialsProvider ??
      (() => {
        try {
          return session.getState().credentials ?? null;
        } catch {
          return null;
        }
      }),
  });

  let unsubscribeInvalidation = null;
  if (typeof session.onSessionInvalidated === 'function') {
    unsubscribeInvalidation = session.onSessionInvalidated(() => {
      controller.invalidateSession();
    });
  }

  return {
    controller,
    adapter,
    /**
     * Resolve + load a live channel from a normalized browsing item
     * ({streamId, name, categoryId}) — display metadata only; the
     * stream URL is built inside the resolver and never returns here.
     * Resolves true when READY, false when superseded/stale; rejects
     * with a coded safe error on validation/auth/resolve failure.
     */
    async openChannel(channel) {
      // Single validation path: the controller validates and lands in
      // ERROR for malformed channels (missing/non-id streamId etc.).
      return controller.load({
        contentType: 'live',
        providerId: channel?.streamId,
        title: typeof channel?.name === 'string' ? channel.name : null,
        categoryId: channel?.categoryId ?? null,
      });
    },
    /**
     * Resolve + load a movie from a normalized browsing item. The
     * validated containerExtension is preserved into the source; a
     * missing/invalid container fails validation/resolution with a
     * coded error — no extension is ever guessed or substituted.
     */
    async openVodMovie(movie) {
      return controller.load({
        contentType: 'vod',
        providerId: movie?.streamId,
        title: typeof movie?.title === 'string' ? movie.title : null,
        categoryId: movie?.categoryId ?? null,
        containerExtension: movie?.containerExtension ?? null,
      });
    },
    /**
     * Resolve + load a series episode from normalized detail parts
     * ({seriesId, season:{seasonNumber}, episode:{episodeId,
     * episodeNum, title, containerExtension}}). The episode ID — never
     * the series ID — is the provider identifier; a missing/invalid
     * containerExtension fails validation/resolution safely.
     */
    async openSeriesEpisode({ seriesId, season, episode } = {}) {
      return controller.load({
        contentType: 'series-episode',
        providerId: episode?.episodeId,
        seriesId: seriesId ?? null,
        seasonNumber: season?.seasonNumber ?? null,
        episodeNum: episode?.episodeNum ?? null,
        title: typeof episode?.title === 'string' ? episode.title : null,
        containerExtension: episode?.containerExtension ?? null,
      });
    },
    /** Generic validated-source entry point. */
    async openSource(source) {
      return controller.load(source);
    },
    stop() {
      controller.stop();
    },
    dispose() {
      unsubscribeInvalidation?.();
      unsubscribeInvalidation = null;
      controller.teardown();
    },
    isPlaybackError,
  };
}
