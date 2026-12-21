-- Adds nutrient-solution recipes (FR-014 nutrient management, FR-016 nutrient distribution).
-- Run after 001_srs_gaps.sql on databases created from an older schema.sql. Safe to re-run.
CREATE TABLE IF NOT EXISTS `nutrient_solutions` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id` BIGINT UNSIGNED NOT NULL,
  `subject_type` ENUM('hydroponic_system','vertical_facility','aquaponic_system') NOT NULL DEFAULT 'hydroponic_system',
  `subject_id` INT NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `preset` VARCHAR(64) NULL,
  `growth_stage` VARCHAR(64) NULL,
  `targets` TEXT NOT NULL,
  `source_water` TEXT NULL,
  `options` TEXT NULL,
  `result` TEXT NOT NULL,
  `ec_estimate_ms_cm` DECIMAL(6,3) NULL,
  `status` ENUM('draft','approved','archived') NOT NULL DEFAULT 'draft',
  `approved_by` BIGINT UNSIGNED NULL,
  `approved_at` DATETIME NULL,
  `notes` TEXT NULL,
  `created_by` BIGINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  KEY `ix_subject_type_subject_id_status` (`subject_type`, `subject_id`, `status`),
  CONSTRAINT `fk_nutrient_solutions_organization_id` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_nutrient_solutions_approved_by` FOREIGN KEY (`approved_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='ADDITIONAL: nutrient-solution recipes for hydroponic / vertical / aquaponic systems';
