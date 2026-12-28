-- ============================================================================
-- SoCo Portal - Realistic Demo Data (SEPARATE FROM PRODUCTION SCHEMA)
-- Run ONLY in development/testing environments after database/schema.sql.
-- Note: Run database/install.php to initialize PHP password_hash() credentials,
-- or use the default bcrypt hashes below:
--   Admin:     admin / Admin@123
--   KAM 1:     kam_rohan / Kam@123
--   KAM 2:     kam_priya / Kam@123
--   Principal: principal_abc / Principal@123
--   Principal: principal_green / Principal@123
-- ============================================================================

USE `soco_portal`;

-- Demo Schools
INSERT INTO `schools` (`id`, `school_code`, `school_name`, `address`, `contact_person`, `contact_number`, `email`, `is_active`) VALUES
(101, 'SCH-2026-ABC', 'ABC Public School', '42 MG Road, Indiranagar, Bengaluru 560038', 'Dr. Meera Nair', '+91 98450 11223', 'principal@abcschool.edu.in', 1),
(102, 'SCH-2026-GRN', 'Greenfield International Academy', '18 Jubilee Hills, Hyderabad 500033', 'Mr. Rajesh Kulkarni', '+91 98490 44556', 'principal@greenfield.edu.in', 1)
ON DUPLICATE KEY UPDATE `school_name` = VALUES(`school_name`);

-- Demo Users (bcrypt hashes generated for standard testing; install.php also refreshes with password_hash())
INSERT INTO `users` (`id`, `role_id`, `school_id`, `full_name`, `username`, `email`, `phone`, `password_hash`, `is_active`) VALUES
(1,  1, NULL, 'SoCo Operations Admin', 'admin',           'admin@soco.in',              '+91 99000 00001', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 1),
(2,  2, NULL, 'Rohan Sharma',          'kam_rohan',       'rohan.kam@soco.in',          '+91 99000 00002', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 1),
(3,  2, NULL, 'Priya Menon',           'kam_priya',       'priya.kam@soco.in',          '+91 99000 00003', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 1),
(4,  3, 101,  'Dr. Meera Nair',        'principal_abc',   'principal@abcschool.edu.in', '+91 98450 11223', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 1),
(5,  3, 102,  'Mr. Rajesh Kulkarni',   'principal_green', 'principal@greenfield.edu.in','+91 98490 44556', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 1)
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

-- KAM Assignments (Rohan -> ABC School ONLY; Priya -> Greenfield ONLY)
INSERT INTO `kam_school_assignments` (`kam_user_id`, `school_id`, `assigned_by`, `is_active`) VALUES
(2, 101, 1, 1),
(3, 102, 1, 1)
ON DUPLICATE KEY UPDATE `is_active` = 1;

-- Explicit School-wise KAM Permissions (Demo)
INSERT INTO `kam_school_permissions` (
  `kam_user_id`, `school_id`,
  `can_view_school`, `can_view_students`, `can_upload_excel`, `can_edit_students`,
  `can_update_measurement_status`, `can_update_measurement_date`,
  `can_update_product_status`, `can_update_delivery_date`,
  `can_view_issues`, `can_update_issue_status`,
  `can_add_products`, `can_edit_products`, `can_delete_products`,
  `can_manage_classes`, `can_manage_sections`, `updated_by`
) VALUES
(2, 101, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1),
(3, 102, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 0, 0, 1, 1, 1)
ON DUPLICATE KEY UPDATE
  `can_manage_classes` = VALUES(`can_manage_classes`),
  `can_manage_sections` = VALUES(`can_manage_sections`);

-- School Purchased Products
INSERT IGNORE INTO `school_products` (`school_id`, `product_id`)
SELECT 101, id FROM `products` WHERE `product_code` IN ('PRD-SHIRT','PRD-PANT','PRD-BLAZER','PRD-TIE');

INSERT IGNORE INTO `school_products` (`school_id`, `product_id`)
SELECT 102, id FROM `products` WHERE `product_code` IN ('PRD-SHIRT','PRD-SKIRT','PRD-TRACK','PRD-BELT');

-- Classes & Sections
INSERT INTO `classes` (`id`, `school_id`, `class_name`, `sort_order`) VALUES
(101, 101, 'Grade 5', 5),
(102, 101, 'Grade 6', 6),
(103, 102, 'Grade 4', 4)
ON DUPLICATE KEY UPDATE `sort_order` = VALUES(`sort_order`);

INSERT INTO `sections` (`id`, `class_id`, `section_name`) VALUES
(101, 101, 'A'),
(102, 101, 'B'),
(103, 102, 'A'),
(104, 103, 'A')
ON DUPLICATE KEY UPDATE `section_name` = VALUES(`section_name`);

-- Students (Includes Arun from ABC School per specification)
INSERT INTO `students` (`id`, `school_id`, `academic_year_id`, `class_id`, `section_id`, `admission_no`, `student_name`, `gender`, `parent_phone`) VALUES
(101, 101, 2, 101, 101, 'ABC-2026-001', 'Arun Kumar',   'Male',   '+91 98451 10001'),
(102, 101, 2, 101, 102, 'ABC-2026-002', 'Ananya Rao',   'Female', '+91 98451 10002'),
(103, 101, 2, 102, 103, 'ABC-2026-003', 'Vikram Patel', 'Male',   '+91 98451 10003'),
(104, 102, 2, 103, 104, 'GRN-2026-001', 'Diya Reddy',   'Female', '+91 98491 20001')
ON DUPLICATE KEY UPDATE `student_name` = VALUES(`student_name`);

-- Orders
INSERT INTO `school_orders` (`id`, `order_number`, `school_id`, `academic_year_id`, `student_id`, `order_date`, `expected_delivery_date`, `notes`, `created_by`) VALUES
(101, 'ORD-2026-1001', 101, 2, 101, '2026-06-05', '2026-06-20', 'Full uniform set for Arun', 1),
(102, 'ORD-2026-1002', 101, 2, 102, '2026-06-06', '2026-06-22', 'Regular uniform order', 1),
(103, 'ORD-2026-1003', 102, 2, 104, '2026-06-08', '2026-06-25', 'Greenfield starter pack', 1)
ON DUPLICATE KEY UPDATE `notes` = VALUES(`notes`);

-- Order Items (Arun has Shirt, Pant, Blazer, Tie — each tracked independently!)
INSERT INTO `order_items` (`id`, `order_id`, `product_id`, `quantity`, `unit_price`) VALUES
(101, 101, (SELECT id FROM products WHERE product_code='PRD-SHIRT'),  2, 450.00),
(102, 101, (SELECT id FROM products WHERE product_code='PRD-PANT'),   2, 620.00),
(103, 101, (SELECT id FROM products WHERE product_code='PRD-BLAZER'), 1, 1650.00),
(104, 101, (SELECT id FROM products WHERE product_code='PRD-TIE'),    1, 180.00),
(105, 102, (SELECT id FROM products WHERE product_code='PRD-SHIRT'),  2, 450.00),
(106, 102, (SELECT id FROM products WHERE product_code='PRD-BLAZER'), 1, 1650.00),
(107, 103, (SELECT id FROM products WHERE product_code='PRD-SHIRT'),  2, 450.00),
(108, 103, (SELECT id FROM products WHERE product_code='PRD-TRACK'),  1, 980.00)
ON DUPLICATE KEY UPDATE `quantity` = VALUES(`quantity`);

-- Independent Measurements
INSERT INTO `measurements` (`order_item_id`, `status`, `measurement_date`, `size_details`, `recorded_by`) VALUES
(101, 'Completed', '2026-06-08', 'Chest 30 / Len 22', 2),
(102, 'Completed', '2026-06-08', 'Waist 26 / Len 32', 2),
(103, 'Completed', '2026-06-09', 'Size 32',           2),
(104, 'Pending',   NULL,         NULL,                NULL),
(105, 'Completed', '2026-06-09', 'Chest 28',          2),
(106, 'Pending',   NULL,         NULL,                NULL),
(107, 'Completed', '2026-06-10', 'Chest 27',          3),
(108, 'Pending',   NULL,         NULL,                NULL)
ON DUPLICATE KEY UPDATE `status` = VALUES(`status`);

-- Independent Deliveries
-- Arun: Shirt=Delivered, Pant=Delivered, Blazer=Processing, Tie=Pending
INSERT INTO `deliveries` (`id`, `order_item_id`, `status`, `expected_delivery_date`, `actual_delivery_date`, `updated_by`) VALUES
(101, 101, 'Delivered',          '2026-06-20', '2026-06-18', 2),
(102, 102, 'Delivered',          '2026-06-20', '2026-06-18', 2),
(103, 103, 'Processing',         '2026-06-25', NULL,         2),
(104, 104, 'Pending',            '2026-06-25', NULL,         NULL),
(105, 105, 'Dispatched',         '2026-06-22', NULL,         2),
(106, 106, 'Pending',            '2026-06-26', NULL,         NULL),
(107, 107, 'Delivered',          '2026-06-25', '2026-06-21', 3),
(108, 108, 'Ready for Dispatch', '2026-06-28', NULL,         3)
ON DUPLICATE KEY UPDATE `status` = VALUES(`status`);

-- Sample Post-Delivery Issue (ONLY on Arun's Delivered Shirt!)
INSERT INTO `issues` (`id`, `issue_code`, `order_item_id`, `delivery_id`, `school_id`, `student_id`, `product_id`, `category`, `description`, `status`, `reported_by`, `assigned_to`, `reported_date`, `resolution_remarks`) VALUES
(101, 'ISS-2026-DEMO01', 101, 101, 101, 101, (SELECT id FROM products WHERE product_code='PRD-SHIRT'), 'Loose Fitting', 'Shirt sleeves are approximately 1 inch longer than measured size.', 'Under Review', 4, 2, '2026-06-19', 'Assigned to tailoring QA team for sleeve alteration.')
ON DUPLICATE KEY UPDATE `status` = VALUES(`status`);

INSERT INTO `issue_history` (`issue_id`, `old_status`, `new_status`, `changed_by`, `remarks`) VALUES
(101, NULL,   'Open',         4, 'Issue reported: Loose Fitting'),
(101, 'Open', 'Under Review', 1, 'Assigned to Rohan Sharma for alteration pickup.');

INSERT INTO `activity_logs` (`user_id`, `school_id`, `action`, `entity_type`, `entity_id`, `details`, `ip_address`) VALUES
(1, 101, 'ADD_SCHOOL',         'school',       101, 'Registered ABC Public School (Demo)', '127.0.0.1'),
(2, 101, 'UPDATE_DELIVERY',    'delivery',     101, 'Arun Kumar - School Shirt: Dispatched -> Delivered', '127.0.0.1'),
(4, 101, 'RAISE_ISSUE',        'issue',        101, 'Raised ISS-2026-DEMO01 (Loose Fitting) for Arun Kumar - School Shirt', '127.0.0.1');
