const express = require('express');
const { authRequired, clearUserCache } = require('../middleware/auth');
const { adminRequired } = require('../middleware/adminRequired');
const AdminFamilyController = require('../controllers/AdminFamilyController');

const router = express.Router();
router.use(authRequired, adminRequired);

router.get('/',              AdminFamilyController.list);
router.get('/:id/members',   AdminFamilyController.getMembers);
router.delete('/:id', (req, res, next) => {
  res.on('finish', clearUserCache); // members of the deleted family lose their cached family_id
  next();
}, AdminFamilyController.remove);

module.exports = router;
