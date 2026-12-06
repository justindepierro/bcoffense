/** An older reply could mark a question answered before moderation cleared it. */
export function visibleQuestionStateSql(question) {
  return `CASE WHEN ${question}.question_state = 'answered' AND NOT EXISTS (
    SELECT 1 FROM discussion_posts answer JOIN users coach ON coach.id = answer.author_id
     WHERE answer.parent_post_id = ${question}.id AND answer.thread_id = ${question}.thread_id
       AND answer.deleted_at IS NULL AND answer.moderation_status = 'approved'
       AND answer.post_type = 'comment' AND coach.role IN ('admin', 'coach', 'assistant', 'assistant_coach')
  ) THEN 'open' ELSE ${question}.question_state END`;
}
