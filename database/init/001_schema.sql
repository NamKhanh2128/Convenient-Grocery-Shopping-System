-- NATEAT - full PostgreSQL schema (derived from backend models + database-schema.md)
-- Idempotent: safe to run on an empty database.

CREATE TABLE IF NOT EXISTS roles (
  role_id   SERIAL PRIMARY KEY,
  role_name VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS users (
  id                    SERIAL PRIMARY KEY,
  email                 VARCHAR(255) NOT NULL UNIQUE,
  password_hash         VARCHAR(255),
  password_plain        VARCHAR(255),
  full_name             VARCHAR(255) NOT NULL,
  phone                 VARCHAR(30),
  role                  VARCHAR(20) DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_locked             BOOLEAN DEFAULT FALSE,
  failed_login_attempts INTEGER DEFAULT 0,
  last_login            TIMESTAMP,
  google_id             VARCHAR(255) UNIQUE,
  avatar_url            VARCHAR(1000),
  auth_provider         VARCHAR(20) NOT NULL DEFAULT 'local',
  is_deleted            BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at            TIMESTAMPTZ,
  created_at            TIMESTAMP DEFAULT NOW(),
  updated_at            TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP NOT NULL,
  revoked    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  used_at    TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS family_groups (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(255) NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  code       VARCHAR(20) UNIQUE,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_members (
  id        SERIAL PRIMARY KEY,
  group_id  INTEGER NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMP DEFAULT NOW(),
  role      VARCHAR(20) DEFAULT 'member'
);

CREATE TABLE IF NOT EXISTS family_invitations (
  id              SERIAL PRIMARY KEY,
  group_id        INTEGER NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  inviter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at      TIMESTAMP DEFAULT NOW(),
  responded_at    TIMESTAMP,
  invited_email   VARCHAR(255),
  token_hash      VARCHAR(64) UNIQUE,
  expires_at      TIMESTAMP,
  UNIQUE (group_id, invited_user_id, status)
);

CREATE TABLE IF NOT EXISTS family_activities (
  id          SERIAL PRIMARY KEY,
  family_id   INTEGER REFERENCES family_groups(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action_type VARCHAR(30) NOT NULL,
  message     TEXT NOT NULL,
  target      VARCHAR(255),
  quantity    NUMERIC,
  created_at  TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_family_activities_family ON family_activities(family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS food_categories (
  id          SERIAL PRIMARY KEY,
  name_vi     VARCHAR(255) NOT NULL,
  name_en     VARCHAR(255) NOT NULL,
  description VARCHAR(1000)
);

CREATE TABLE IF NOT EXISTS units (
  id     SERIAL PRIMARY KEY,
  name   VARCHAR(100) NOT NULL,
  symbol VARCHAR(30) NOT NULL
);

CREATE TABLE IF NOT EXISTS foods (
  id          SERIAL PRIMARY KEY,
  food_name   VARCHAR(255) NOT NULL,
  unit_id     INTEGER NOT NULL REFERENCES units(id),
  category_id INTEGER NOT NULL REFERENCES food_categories(id),
  icon        VARCHAR(255),
  created_at  TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fridge_items (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             VARCHAR(255) NOT NULL,
  quantity         NUMERIC NOT NULL,
  unit_id          INTEGER NOT NULL REFERENCES units(id),
  category_id      INTEGER NOT NULL REFERENCES food_categories(id),
  expiration_date  DATE NOT NULL,
  storage_location VARCHAR(20) DEFAULT 'fridge' CHECK (storage_location IN ('freezer', 'fridge', 'door')),
  added_at         TIMESTAMP DEFAULT NOW(),
  updated_at       TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fridge_item_storage_locations (
  chi_tiet_id      INTEGER PRIMARY KEY REFERENCES fridge_items(id) ON DELETE CASCADE,
  storage_location VARCHAR(50) NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shopping_lists (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id         INTEGER REFERENCES family_groups(id) ON DELETE CASCADE,
  list_type        VARCHAR(20) NOT NULL DEFAULT 'daily' CHECK (list_type IN ('daily', 'weekly')),
  name             VARCHAR(255) NOT NULL,
  plan_date        DATE,
  status           VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMP DEFAULT NOW(),
  updated_at       TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shopping_list_items (
  id                        SERIAL PRIMARY KEY,
  shopping_list_id          INTEGER NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  food_id                   INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  name                      VARCHAR(255) NOT NULL,
  quantity                  NUMERIC NOT NULL,
  unit_id                   INTEGER NOT NULL REFERENCES units(id),
  category_id               INTEGER NOT NULL REFERENCES food_categories(id),
  is_purchased              BOOLEAN DEFAULT FALSE,
  purchased_by              INTEGER REFERENCES users(id) ON DELETE SET NULL,
  purchased_at              TIMESTAMP,
  bought_quantity           NUMERIC DEFAULT 0,
  remaining_quantity        NUMERIC,
  item_status               VARCHAR(20) DEFAULT 'PENDING' CHECK (item_status IN ('PENDING', 'PARTIAL', 'COMPLETED')),
  inventory_synced_quantity NUMERIC DEFAULT 0,
  bought_status             BOOLEAN DEFAULT FALSE,
  created_at                TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS danh_muc_cong_thuc (
  danh_muc_cong_thuc_id SERIAL PRIMARY KEY,
  ten_danh_muc          VARCHAR(255) NOT NULL,
  mo_ta                 TEXT,
  ngay_tao              TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recipes (
  id                 SERIAL PRIMARY KEY,
  name_vi            VARCHAR(255) NOT NULL,
  name_en            VARCHAR(255) NOT NULL,
  description        TEXT,
  instructions       TEXT NOT NULL,
  prep_time          INTEGER,
  cook_time          INTEGER,
  servings           INTEGER,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  is_public          BOOLEAN DEFAULT FALSE,
  shared_with_family BOOLEAN NOT NULL DEFAULT FALSE,
  image_url          VARCHAR(1000),
  danh_muc_id        INTEGER REFERENCES danh_muc_cong_thuc(danh_muc_cong_thuc_id) ON DELETE SET NULL,
  created_at         TIMESTAMP DEFAULT NOW(),
  updated_at         TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recipes_danh_muc_id ON recipes(danh_muc_id);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id          SERIAL PRIMARY KEY,
  recipe_id   INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name        VARCHAR(255) NOT NULL,
  quantity    NUMERIC NOT NULL,
  unit_id     INTEGER NOT NULL REFERENCES units(id),
  category_id INTEGER REFERENCES food_categories(id)
);

CREATE TABLE IF NOT EXISTS meal_plans (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_type  VARCHAR(20) NOT NULL DEFAULT 'weekly' CHECK (plan_type IN ('daily', 'weekly')),
  start_date DATE NOT NULL,
  end_date   DATE NOT NULL,
  status     VARCHAR(20) DEFAULT 'active' CHECK (status IN ('draft', 'active', 'completed')),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS meal_plan_items (
  id           SERIAL PRIMARY KEY,
  meal_plan_id INTEGER NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  meal_date    DATE NOT NULL,
  meal_type    VARCHAR(20) NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  is_cooked    BOOLEAN DEFAULT FALSE,
  created_at   TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS favorite_recipes (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipe_id  INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (user_id, recipe_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       VARCHAR(30) NOT NULL CHECK (type IN ('expiration', 'meal_reminder', 'shopping_update', 'system')),
  title      VARCHAR(255) NOT NULL,
  message    TEXT NOT NULL,
  is_read    BOOLEAN DEFAULT FALSE,
  related_id INTEGER,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS food_usage_events (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  food_id        INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  fridge_item_id INTEGER,
  event_type     VARCHAR(20) NOT NULL,
  quantity       NUMERIC NOT NULL DEFAULT 0,
  unit_id        INTEGER REFERENCES units(id) ON DELETE SET NULL,
  recipe_id      INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
  created_at     TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_food_usage_events_user ON food_usage_events(user_id, event_type, created_at);
