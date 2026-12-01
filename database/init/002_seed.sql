-- NATEAT - demo seed data
-- Accounts:  admin@nateat.vn / Admin@123  (admin)
--            user@nateat.vn  / User@123   (user, family owner)
--            member@nateat.vn / User@123  (user, family member)

INSERT INTO roles (role_name) VALUES ('user'), ('admin') ON CONFLICT DO NOTHING;

INSERT INTO units (name, symbol) VALUES
  ('kg', 'kg'), ('g', 'g'), ('lít', 'l'), ('ml', 'ml'), ('quả', 'quả'),
  ('củ', 'củ'), ('miếng', 'miếng'), ('gói', 'gói'), ('hộp', 'hộp'), ('bó', 'bó');

INSERT INTO food_categories (name_vi, name_en, description) VALUES
  ('Rau củ', 'Vegetables', 'Rau xanh, củ quả tươi'),
  ('Thịt cá', 'Meat & Seafood', 'Thịt gia súc, gia cầm, cá và hải sản'),
  ('Đồ khô', 'Dry goods', 'Gạo, mì, ngũ cốc, đồ khô'),
  ('Sữa & Trứng', 'Dairy & Eggs', 'Sữa, phô mai, trứng'),
  ('Gia vị', 'Spices', 'Gia vị, nước chấm'),
  ('Trái cây', 'Fruits', 'Hoa quả tươi'),
  ('Khác', 'Other', 'Thực phẩm khác');

INSERT INTO foods (food_name, unit_id, category_id, icon) VALUES
  ('Thịt bò',     (SELECT id FROM units WHERE name='g'),     2, '🥩'),
  ('Thịt lợn',    (SELECT id FROM units WHERE name='g'),     2, '🥓'),
  ('Thịt gà',     (SELECT id FROM units WHERE name='kg'),    2, '🍗'),
  ('Cá lóc',      (SELECT id FROM units WHERE name='kg'),    2, '🐟'),
  ('Tôm',         (SELECT id FROM units WHERE name='g'),     2, '🦐'),
  ('Cà chua',     (SELECT id FROM units WHERE name='quả'),   1, '🍅'),
  ('Hành tây',    (SELECT id FROM units WHERE name='củ'),    1, '🧅'),
  ('Cà rốt',      (SELECT id FROM units WHERE name='củ'),    1, '🥕'),
  ('Khoai tây',   (SELECT id FROM units WHERE name='củ'),    1, '🥔'),
  ('Rau muống',   (SELECT id FROM units WHERE name='bó'),    1, '🥬'),
  ('Cải thảo',    (SELECT id FROM units WHERE name='kg'),    1, '🥬'),
  ('Hành lá',     (SELECT id FROM units WHERE name='bó'),    1, '🌿'),
  ('Tỏi',         (SELECT id FROM units WHERE name='củ'),    5, '🧄'),
  ('Gừng',        (SELECT id FROM units WHERE name='củ'),    5, '🫚'),
  ('Nước mắm',    (SELECT id FROM units WHERE name='ml'),    5, '🫙'),
  ('Muối',        (SELECT id FROM units WHERE name='g'),     5, '🧂'),
  ('Đường',       (SELECT id FROM units WHERE name='g'),     5, '🍬'),
  ('Gạo',         (SELECT id FROM units WHERE name='kg'),    3, '🍚'),
  ('Bánh phở',    (SELECT id FROM units WHERE name='g'),     3, '🍜'),
  ('Mì gói',      (SELECT id FROM units WHERE name='gói'),   3, '🍜'),
  ('Trứng gà',    (SELECT id FROM units WHERE name='quả'),   4, '🥚'),
  ('Sữa tươi',    (SELECT id FROM units WHERE name='lít'),   4, '🥛'),
  ('Đậu phụ',     (SELECT id FROM units WHERE name='miếng'), 7, '🧈'),
  ('Chuối',       (SELECT id FROM units WHERE name='quả'),   6, '🍌'),
  ('Táo',         (SELECT id FROM units WHERE name='quả'),   6, '🍎');

INSERT INTO users (email, password_hash, password_plain, full_name, phone, role) VALUES
  ('admin@nateat.vn',  '$2b$10$Fswc2vXgLioCKy7/BeObrOo.b/vS76R5llm3Ng1YXKO.PuU8dcpSy', 'Admin@123', 'Quản trị viên', '0900000001', 'admin'),
  ('user@nateat.vn',   '$2b$10$MZzFh2AKSwQoisNUql837egdFBbGdfunLBg3FqxTVamR.yxvAQwaO', 'User@123',  'Nguyễn Văn An',  '0900000002', 'user'),
  ('member@nateat.vn', '$2b$10$MZzFh2AKSwQoisNUql837egdFBbGdfunLBg3FqxTVamR.yxvAQwaO', 'User@123',  'Trần Thị Bình',  '0900000003', 'user'),
  ('namkhanh@nateat.vn', '$2b$10$MZzFh2AKSwQoisNUql837egdFBbGdfunLBg3FqxTVamR.yxvAQwaO', 'User@123', 'Nam Khánh', '0900000004', 'user');

INSERT INTO family_groups (name, created_by, code) VALUES ('Gia đình An', 2, 'NATEAT01');
INSERT INTO group_members (group_id, user_id, role) VALUES (1, 2, 'admin'), (1, 3, 'member'), (1, 4, 'member');

INSERT INTO danh_muc_cong_thuc (ten_danh_muc, mo_ta) VALUES
  ('Món chính', 'Các món ăn chính trong bữa cơm'),
  ('Món canh', 'Canh, súp'),
  ('Món sáng', 'Bữa sáng nhanh gọn'),
  ('Món chay', 'Món ăn không thịt');

INSERT INTO recipes (name_vi, name_en, description, instructions, prep_time, cook_time, servings, created_by, is_public, image_url) VALUES
  ('Phở bò', 'Beef pho', 'Món phở bò truyền thống Hà Nội với nước dùng thơm.',
   E'1. Nướng gừng, hành tây cho thơm.\n2. Hầm xương bò 3 tiếng lấy nước dùng.\n3. Trần bánh phở, xếp thịt bò thái mỏng.\n4. Chan nước dùng sôi, thêm hành lá.', 30, 180, 4, NULL, TRUE,
   'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?w=800'),
  ('Canh chua cá lóc', 'Sour fish soup', 'Canh chua miền Nam thanh mát.',
   E'1. Làm sạch cá, cắt khúc.\n2. Đun sôi nước, cho cà chua vào.\n3. Thả cá, nêm nước mắm, đường.\n4. Thêm rau thơm, tắt bếp.', 15, 25, 4, NULL, TRUE,
   'https://images.unsplash.com/photo-1547592180-85f173990554?w=800'),
  ('Trứng chiên cà chua', 'Tomato fried eggs', 'Món nhanh gọn cho bữa tối bận rộn.',
   E'1. Đánh tan trứng với chút muối.\n2. Xào cà chua với tỏi.\n3. Đổ trứng vào, đảo nhẹ đến khi chín.', 5, 10, 2, NULL, TRUE,
   'https://images.unsplash.com/photo-1525351484163-7529414344d8?w=800'),
  ('Thịt kho trứng', 'Braised pork with eggs', 'Món kho đậm đà ngày Tết.',
   E'1. Luộc trứng, bóc vỏ.\n2. Ướp thịt với nước mắm, đường, tỏi.\n3. Kho thịt với nước dừa 1 tiếng.\n4. Cho trứng vào kho thêm 20 phút.', 20, 80, 4, NULL, TRUE,
   'https://images.unsplash.com/photo-1623689046286-01d812cc8b8f?w=800'),
  ('Rau muống xào tỏi', 'Stir-fried morning glory', 'Món rau quen thuộc của mọi gia đình.',
   E'1. Nhặt rau muống, rửa sạch.\n2. Phi thơm tỏi.\n3. Xào rau lửa lớn, nêm nước mắm.', 10, 5, 3, NULL, TRUE,
   'https://images.unsplash.com/photo-1512058564366-18510be2db19?w=800'),
  ('Gà xào gừng', 'Ginger chicken', 'Gà xào gừng thơm ấm.',
   E'1. Chặt gà miếng vừa ăn, ướp nước mắm.\n2. Phi gừng tỏi thơm.\n3. Xào gà đến khi săn, thêm chút nước, đun 15 phút.', 15, 25, 3, NULL, TRUE,
   'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?w=800'),
  ('Đậu phụ sốt cà chua', 'Tofu in tomato sauce', 'Món chay đơn giản, đưa cơm.',
   E'1. Chiên vàng đậu phụ.\n2. Xào cà chua thành sốt.\n3. Cho đậu vào rim 5 phút, rắc hành lá.', 10, 15, 3, NULL, TRUE,
   'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800'),
  ('Canh cải thảo thịt bằm', 'Napa cabbage soup', 'Canh ngọt mát cho bữa cơm gia đình.',
   E'1. Xào sơ thịt bằm.\n2. Thêm nước đun sôi.\n3. Cho cải thảo vào, nêm muối, nước mắm.', 10, 15, 4, 2, FALSE,
   'https://images.unsplash.com/photo-1604152135912-04a022e23696?w=800');

UPDATE recipes SET danh_muc_id = CASE id WHEN 1 THEN 3 WHEN 2 THEN 2 WHEN 3 THEN 1 WHEN 4 THEN 1 WHEN 5 THEN 4 WHEN 6 THEN 1 WHEN 7 THEN 4 WHEN 8 THEN 2 END WHERE id BETWEEN 1 AND 8;

INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit_id, category_id) VALUES
  (1, 'Thịt bò', 400, (SELECT id FROM units WHERE name='g'), 2),
  (1, 'Bánh phở', 500, (SELECT id FROM units WHERE name='g'), 3),
  (1, 'Hành tây', 1, (SELECT id FROM units WHERE name='củ'), 1),
  (1, 'Gừng', 1, (SELECT id FROM units WHERE name='củ'), 5),
  (1, 'Hành lá', 1, (SELECT id FROM units WHERE name='bó'), 1),
  (2, 'Cá lóc', 1, (SELECT id FROM units WHERE name='kg'), 2),
  (2, 'Cà chua', 3, (SELECT id FROM units WHERE name='quả'), 1),
  (2, 'Nước mắm', 30, (SELECT id FROM units WHERE name='ml'), 5),
  (3, 'Trứng gà', 4, (SELECT id FROM units WHERE name='quả'), 4),
  (3, 'Cà chua', 2, (SELECT id FROM units WHERE name='quả'), 1),
  (3, 'Tỏi', 1, (SELECT id FROM units WHERE name='củ'), 5),
  (4, 'Thịt lợn', 600, (SELECT id FROM units WHERE name='g'), 2),
  (4, 'Trứng gà', 6, (SELECT id FROM units WHERE name='quả'), 4),
  (4, 'Nước mắm', 50, (SELECT id FROM units WHERE name='ml'), 5),
  (4, 'Đường', 30, (SELECT id FROM units WHERE name='g'), 5),
  (5, 'Rau muống', 2, (SELECT id FROM units WHERE name='bó'), 1),
  (5, 'Tỏi', 1, (SELECT id FROM units WHERE name='củ'), 5),
  (6, 'Thịt gà', 1, (SELECT id FROM units WHERE name='kg'), 2),
  (6, 'Gừng', 1, (SELECT id FROM units WHERE name='củ'), 5),
  (6, 'Tỏi', 1, (SELECT id FROM units WHERE name='củ'), 5),
  (7, 'Đậu phụ', 4, (SELECT id FROM units WHERE name='miếng'), 7),
  (7, 'Cà chua', 3, (SELECT id FROM units WHERE name='quả'), 1),
  (7, 'Hành lá', 1, (SELECT id FROM units WHERE name='bó'), 1),
  (8, 'Cải thảo', 1, (SELECT id FROM units WHERE name='kg'), 1),
  (8, 'Thịt lợn', 200, (SELECT id FROM units WHERE name='g'), 2);

-- Fridge for demo user (some items expiring soon)
INSERT INTO fridge_items (user_id, name, quantity, unit_id, category_id, expiration_date, storage_location) VALUES
  (2, 'Thịt bò',  500, (SELECT id FROM units WHERE name='g'),   2, CURRENT_DATE + 2,  'fridge'),
  (2, 'Cà chua',  6,   (SELECT id FROM units WHERE name='quả'), 1, CURRENT_DATE + 5,  'fridge'),
  (2, 'Trứng gà', 10,  (SELECT id FROM units WHERE name='quả'), 4, CURRENT_DATE + 14, 'door'),
  (2, 'Thịt gà',  1,   (SELECT id FROM units WHERE name='kg'),  2, CURRENT_DATE + 30, 'freezer'),
  (2, 'Sữa tươi', 1,   (SELECT id FROM units WHERE name='lít'), 4, CURRENT_DATE + 1,  'fridge'),
  (3, 'Rau muống', 2,  (SELECT id FROM units WHERE name='bó'),  1, CURRENT_DATE + 2,  'fridge'),
  (3, 'Tỏi',      3,   (SELECT id FROM units WHERE name='củ'),  5, CURRENT_DATE + 60, 'door');

INSERT INTO shopping_lists (user_id, group_id, list_type, name, plan_date, status, assigned_user_id) VALUES
  (2, 1, 'daily', 'Đi chợ cuối tuần', CURRENT_DATE + 1, 'active', 3);
INSERT INTO shopping_list_items (shopping_list_id, food_id, name, quantity, unit_id, category_id, remaining_quantity) VALUES
  (1, (SELECT id FROM foods WHERE food_name='Cá lóc'), 'Cá lóc', 1, (SELECT id FROM units WHERE name='kg'), 2, 1),
  (1, (SELECT id FROM foods WHERE food_name='Rau muống'), 'Rau muống', 2, (SELECT id FROM units WHERE name='bó'), 1, 2),
  (1, (SELECT id FROM foods WHERE food_name='Gạo'), 'Gạo', 5, (SELECT id FROM units WHERE name='kg'), 3, 5);

INSERT INTO meal_plans (user_id, plan_type, start_date, end_date, status) VALUES
  (2, 'weekly', date_trunc('week', CURRENT_DATE)::date, (date_trunc('week', CURRENT_DATE) + INTERVAL '6 days')::date, 'active');
INSERT INTO meal_plan_items (meal_plan_id, recipe_id, meal_date, meal_type) VALUES
  (1, 1, CURRENT_DATE, 'breakfast'),
  (1, 3, CURRENT_DATE, 'lunch'),
  (1, 2, CURRENT_DATE, 'dinner'),
  (1, 5, CURRENT_DATE + 1, 'dinner');

INSERT INTO favorite_recipes (user_id, recipe_id) VALUES (2, 1), (2, 3);

INSERT INTO notifications (user_id, type, title, message, related_id) VALUES
  (2, 'expiration', 'Thực phẩm sắp hết hạn', 'Sữa tươi sẽ hết hạn vào ngày mai.', 5),
  (2, 'shopping_update', 'Danh sách mua sắm', 'Trần Thị Bình được giao đi chợ cuối tuần.', 1),
  (3, 'system', 'Chào mừng', 'Chào mừng bạn đến với NATEAT!', NULL);

INSERT INTO food_usage_events (user_id, food_id, event_type, quantity, unit_id, recipe_id, created_at) VALUES
  (2, (SELECT id FROM foods WHERE food_name='Trứng gà'), 'used', 4, (SELECT id FROM units WHERE name='quả'), 3, NOW() - INTERVAL '3 days'),
  (2, (SELECT id FROM foods WHERE food_name='Cà chua'), 'used', 2, (SELECT id FROM units WHERE name='quả'), 3, NOW() - INTERVAL '3 days'),
  (2, (SELECT id FROM foods WHERE food_name='Thịt bò'), 'used', 300, (SELECT id FROM units WHERE name='g'), 1, NOW() - INTERVAL '6 days'),
  (2, (SELECT id FROM foods WHERE food_name='Rau muống'), 'wasted', 1, (SELECT id FROM units WHERE name='bó'), NULL, NOW() - INTERVAL '8 days'),
  (3, (SELECT id FROM foods WHERE food_name='Thịt gà'), 'used', 1, (SELECT id FROM units WHERE name='kg'), 6, NOW() - INTERVAL '10 days');

INSERT INTO family_activities (family_id, user_id, action_type, message, target) VALUES
  (1, 2, 'family', 'đã tạo gia đình "Gia đình An"', 'Gia đình An'),
  (1, 3, 'family', 'đã tham gia gia đình bằng mã mời', 'Gia đình An'),
  (1, 4, 'family', 'đã tham gia gia đình bằng mã mời', 'Gia đình An'),
  (1, 2, 'shopping', 'đã tạo danh sách mua sắm "Đi chợ cuối tuần"', 'Đi chợ cuối tuần');
