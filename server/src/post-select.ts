// Shared read contract: offline migration must prepare this before publishing a candidate.
const legacyPostColumns = `p.id,p.x_post_id AS xPostId,p.reply_to_x_post_id AS replyToXPostId,p.first_source_id AS firstSourceId,s.name AS sourceName,p.author_name AS authorName,p.author_handle AS authorHandle,p.source_language AS sourceLanguage,p.body_rich_json AS bodyRichJson,p.post_translation AS postTranslation,p.translation_status AS translationStatus,p.translation_error AS translationError,p.translation_skip_reason AS translationSkipReason,p.media_json AS mediaJson,CASE WHEN p.author_avatar_url IS NOT NULL AND p.author_avatar_url<>'' THEN 1 ELSE 0 END AS avatarAvailable,p.quote_post_json AS quotePostJson,p.repost_post_json AS repostPostJson,CASE WHEN json_valid(p.raw_capture_json) AND json_extract(p.raw_capture_json,'$.isRepost')=1 THEN 1 ELSE 0 END AS isRepost,p.source_url AS sourceUrl,p.published_at AS publishedAt,p.favorited_at AS favoritedAt,COALESCE(p.published_at,p.collected_at) AS sortTime,p.category,p.quality_score AS qualityScore,p.is_read AS isRead,p.is_favorite AS isFavorite,p.is_recommended AS isRecommended,p.recommendation_job_id AS recommendationJobId,p.score_reason AS scoreReason`;
const postFrom = 'FROM posts p LEFT JOIN crawl_sources s ON s.id=p.first_source_id';
const postColumns = `${legacyPostColumns},p.x_author_id AS xAuthorId,p.favorite_kind AS favoriteKind,p.translation_manual AS translationManual,
  CASE WHEN p.post_translation IS NOT NULL AND json_valid(p.feature) THEN json_extract(p.feature,'$.translationOffset') END AS translationOffset,
  CASE WHEN p.post_translation IS NOT NULL THEN COALESCE(CASE WHEN json_valid(p.feature) THEN json_extract(p.feature,'$.translationTarget') END,'zh') END AS translationTarget,
  COALESCE(post_youtube.external_id,post_youtube.identifier,CASE WHEN p.x_post_id GLOB 'yt:*'
    THEN (SELECT channel_id FROM youtube_videos WHERE post_id=p.id) END) AS youtubeChannelId,
  CASE WHEN s.deleted_at IS NULL THEN post_youtube.avatar_url END AS youtubeAvatarUrl,
  CASE WHEN s.deleted_at IS NULL THEN post_youtube.avatar_checked_at END AS youtubeAvatarCheckedAt`;
export const postSelect = `SELECT ${postColumns} ${postFrom}
  LEFT JOIN subscriptions post_youtube ON p.x_post_id GLOB 'yt:*' AND post_youtube.id=s.subscription_id AND post_youtube.platform='youtube'`;
// The offline timeline migration also accepts databases from before typed bookmarks.
export const legacyTimelineSchemaProbe = `SELECT ${legacyPostColumns} ${postFrom} LIMIT 0`;
