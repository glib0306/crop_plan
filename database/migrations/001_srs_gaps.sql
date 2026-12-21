-- Upgrade an existing CLIS database (created from an older schema.sql) to the current schema.
-- Run once, after a verified backup, on MySQL 5.6.3:  mysql clis < database/migrations/001_srs_gaps.sql
-- New installations do not need this: schema.sql already contains everything below.
-- Re-running is safe for the CREATE TABLE statements; the ALTER TABLE fails harmlessly
-- ("Duplicate column name") if it was already applied.

-- documented additional table: environment and water-quality readings (FR-013/014/015/016)
CREATE TABLE IF NOT EXISTS `environment_records` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id` BIGINT UNSIGNED NOT NULL,
  `subject_type` ENUM('greenhouse','hydroponic_system','aquaponic_system','vertical_facility','environmental_zone') NOT NULL DEFAULT 'greenhouse',
  `subject_id` INT NOT NULL,
  `recorded_at` DATETIME NOT NULL,
  `air_temp_c` DECIMAL(5,2) NULL,
  `rh_pct` DECIMAL(5,2) NULL,
  `co2_ppm` DECIMAL(7,1) NULL,
  `ppfd_umol_m2_s` DECIMAL(7,1) NULL,
  `water_temp_c` DECIMAL(5,2) NULL,
  `ph` DECIMAL(4,2) NULL,
  `ec_ms_cm` DECIMAL(6,3) NULL,
  `do_mg_l` DECIMAL(6,2) NULL,
  `tan_mg_l` DECIMAL(7,3) NULL,
  `nitrite_mg_l` DECIMAL(7,3) NULL,
  `nitrate_mg_l` DECIMAL(8,2) NULL,
  `out_of_range` TEXT NULL,
  `notes` TEXT NULL,
  `created_by` BIGINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  KEY `ix_subject_type_subject_id_recorded_at` (`subject_type`, `subject_id`, `recorded_at`),
  CONSTRAINT `fk_environment_records_organization_id` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='ADDITIONAL: greenhouse / hydroponic / aquaponic / vertical-farm environment and water-quality readings';

-- documented additional table: pump records (FR-020)
CREATE TABLE IF NOT EXISTS `pumps` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id` BIGINT UNSIGNED NOT NULL,
  `farm_id` BIGINT UNSIGNED NOT NULL,
  `water_source_id` BIGINT UNSIGNED NULL,
  `irrigation_zone_id` BIGINT UNSIGNED NULL,
  `name` VARCHAR(191) NOT NULL,
  `pump_type` ENUM('centrifugal','submersible','turbine','booster','solar','other') NOT NULL DEFAULT 'centrifugal',
  `make` VARCHAR(191) NULL,
  `model` VARCHAR(191) NULL,
  `rated_flow_m3_h` DECIMAL(10,3) NULL,
  `rated_head_m` DECIMAL(8,2) NULL,
  `power_kw` DECIMAL(8,3) NULL,
  `efficiency_pct` DECIMAL(5,2) NULL,
  `installed_on` DATE NULL,
  `notes` TEXT NULL,
  `created_by` BIGINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_pumps_organization_id` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_pumps_farm_id` FOREIGN KEY (`farm_id`) REFERENCES `farms` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `fk_pumps_water_source_id` FOREIGN KEY (`water_source_id`) REFERENCES `water_sources` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT `fk_pumps_irrigation_zone_id` FOREIGN KEY (`irrigation_zone_id`) REFERENCES `irrigation_zones` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='ADDITIONAL: pump records (equipment data only; CLIS never operates pumps)';

-- production cycles linked to a facility instead of a field allocation (FR-013/016)
ALTER TABLE `production_batches`
  ADD COLUMN `facility_type` ENUM('greenhouse','hydroponic_system','aquaponic_system','vertical_facility') NULL AFTER `unit`,
  ADD COLUMN `facility_id` INT NULL AFTER `facility_type`,
  ADD COLUMN `crop_id` BIGINT UNSIGNED NULL AFTER `facility_id`,
  ADD COLUMN `status` ENUM('planned','growing','harvested','cancelled') NOT NULL DEFAULT 'planned' AFTER `crop_id`,
  ADD COLUMN `notes` TEXT NULL AFTER `status`,
  ADD KEY `ix_facility_type_facility_id` (`facility_type`, `facility_id`),
  ADD CONSTRAINT `fk_production_batches_crop_id` FOREIGN KEY (`crop_id`) REFERENCES `crops` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- soil type catalogue additions (FR-018); existing codes are left as they are
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SAND', 'Sand', 'USDA texture', 'sand' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SAND');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'LOAMY_SAND', 'Loamy sand', 'USDA texture', 'loamy sand' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'LOAMY_SAND');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SANDY_LOAM', 'Sandy loam', 'USDA texture', 'sandy loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SANDY_LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'LOAM', 'Loam', 'USDA texture', 'loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SILT_LOAM', 'Silt loam', 'USDA texture', 'silt loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SILT_LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'CLAY_LOAM', 'Clay loam', 'USDA texture', 'clay loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'CLAY_LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'CLAY', 'Clay', 'USDA texture', 'clay' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'CLAY');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SILT', 'Silt', 'USDA texture', 'silt' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SILT');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SANDY_CLAY_LOAM', 'Sandy clay loam', 'USDA texture', 'sandy clay loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SANDY_CLAY_LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SILTY_CLAY_LOAM', 'Silty clay loam', 'USDA texture', 'silty clay loam' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SILTY_CLAY_LOAM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SANDY_CLAY', 'Sandy clay', 'USDA texture', 'sandy clay' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SANDY_CLAY');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'SILTY_CLAY', 'Silty clay', 'USDA texture', 'silty clay' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'SILTY_CLAY');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_VR', 'Vertisols', 'WRB 2022', 'clay' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_VR');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_FL', 'Fluvisols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_FL');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_FR', 'Ferralsols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_FR');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_LV', 'Luvisols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_LV');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_CM', 'Cambisols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_CM');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_AR', 'Arenosols', 'WRB 2022', 'sand' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_AR');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_CH', 'Chernozems', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_CH');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_GL', 'Gleysols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_GL');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_AC', 'Acrisols', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_AC');
INSERT INTO `soil_types` (`code`, `name`, `classification_system`, `texture_class`) SELECT 'WRB_SC', 'Solonchaks', 'WRB 2022', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `soil_types` WHERE `code` = 'WRB_SC');
