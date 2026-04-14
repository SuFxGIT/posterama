CREATE TABLE `season_poster_states` (
  `folder_id`     text NOT NULL,
  `dir_title`     text NOT NULL,
  `season_number` integer NOT NULL,
  `has_poster`    integer NOT NULL,
  PRIMARY KEY(`folder_id`, `dir_title`, `season_number`),
  FOREIGN KEY (`folder_id`) REFERENCES `asset_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
