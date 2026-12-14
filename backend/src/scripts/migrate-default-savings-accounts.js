#!/usr/bin/env node
/**
 * Migration script to create default savings accounts for existing members.
 * Run this once after deploying the multi-savings accounts feature.
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

import Member from '../models/Member.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import SavingsSettings from '../models/SavingsSettings.js';
import { periodOf } from '../services/monthly-savings.service.js';
import { MEMBER_SAVINGS_ACCOUNT_STATUS } from '../config/constants.js';

async function main() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/shomiti';
  
  console.log('Connecting to MongoDB...');
  await mongoose.connect(mongoUri);
  console.log('Connected!');

  try {
    // Get the global savings start period from settings (if any)
    const settings = await SavingsSettings.findOne({ isActive: true }).sort({ year: -1 }).lean();
    const globalStartPeriod = settings?.savingsStartPeriod || null;

    // Find all active members without any savings account
    const members = await Member.find({ 
      status: 'active' 
    }).select('_id code fullName joinDate createdAt').lean();

    console.log(`Found ${members.length} active members`);

    let created = 0;
    let skipped = 0;

    for (const member of members) {
      // Check if member already has a savings account
      const existingAccount = await MemberSavingsAccount.findOne({ 
        member: member._id 
      });

      if (existingAccount) {
        skipped++;
        continue;
      }

      // Determine start period
      const joinPeriod = periodOf(member.joinDate || member.createdAt || new Date());
      let startPeriod = joinPeriod;

      if (globalStartPeriod) {
        if (joinPeriod < globalStartPeriod) {
          startPeriod = joinPeriod;
        } else {
          startPeriod = globalStartPeriod;
        }
      }

      // Ensure start period is not in the future
      const currentPeriod = periodOf(new Date());
      if (startPeriod > currentPeriod) startPeriod = currentPeriod;

      // Create default savings account
      await MemberSavingsAccount.create({
        member: member._id,
        accountNumber: 1,
        startPeriod,
        status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
        note: 'Default savings account created automatically during migration',
      });

      created++;
      console.log(`Created account for member ${member.code} (${member.fullName}) with start period ${startPeriod}`);
    }

    console.log('\nMigration complete!');
    console.log(`Created: ${created} accounts`);
    console.log(`Skipped: ${skipped} members (already had accounts)`);

  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB');
  }
}

main();