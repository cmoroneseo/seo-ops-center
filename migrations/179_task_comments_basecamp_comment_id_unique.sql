-- Migration 179: Keep one imported task comment per Basecamp comment ID.

create unique index if not exists task_comments_basecamp_comment_id_key
    on public.task_comments (basecamp_comment_id)
    where basecamp_comment_id is not null;
