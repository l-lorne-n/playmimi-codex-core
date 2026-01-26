'use client';

import { motion, AnimatePresence, type Variants } from 'motion/react';
import { forwardRef, type ReactNode } from 'react';

// 通用动画变体
export const fadeIn: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};

export const fadeInUp: Variants = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -10 },
};

export const fadeInDown: Variants = {
  initial: { opacity: 0, y: -20 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 10 },
};

export const scaleIn: Variants = {
  initial: { opacity: 0, scale: 0.95 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.95 },
};

export const slideInLeft: Variants = {
  initial: { opacity: 0, x: -20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 },
};

export const slideInRight: Variants = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: 20 },
};

// 列表项动画
export const staggerContainer: Variants = {
  initial: {},
  animate: {
    transition: {
      staggerChildren: 0.05,
    },
  },
};

export const listItem: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -10 },
};

// 消息气泡动画
export const messageBubble: Variants = {
  initial: { opacity: 0, scale: 0.8, y: 10 },
  animate: { 
    opacity: 1, 
    scale: 1, 
    y: 0,
    transition: {
      type: 'spring',
      stiffness: 400,
      damping: 25,
    },
  },
  exit: { opacity: 0, scale: 0.8, y: -10 },
};

// 按钮按下效果
export const buttonPress = {
  whileTap: { scale: 0.97 },
  whileHover: { scale: 1.02 },
  transition: { type: 'spring' as const, stiffness: 400, damping: 17 },
};

// 卡片悬浮效果
export const cardHover = {
  whileHover: {
    y: -4,
    boxShadow: '0 10px 40px -10px rgba(0, 0, 0, 0.3)',
    transition: { type: 'spring' as const, stiffness: 300, damping: 20 },
  },
  whileTap: { scale: 0.98 },
};

// 默认过渡配置
export const defaultTransition = {
  type: 'spring' as const,
  stiffness: 300,
  damping: 30,
};

// 快速过渡
export const fastTransition = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 30,
};

// 页面过渡组件
interface PageTransitionProps {
  children: ReactNode;
  className?: string;
}

export function PageTransition({ children, className }: PageTransitionProps) {
  return (
    <motion.div
      initial="initial"
      animate="animate"
      exit="exit"
      variants={fadeInUp}
      transition={defaultTransition}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// 动画列表容器
interface AnimatedListProps {
  children: ReactNode;
  className?: string;
}

export function AnimatedList({ children, className }: AnimatedListProps) {
  return (
    <motion.div
      initial="initial"
      animate="animate"
      variants={staggerContainer}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// 动画列表项
interface AnimatedListItemProps {
  children: ReactNode;
  className?: string;
}

export const AnimatedListItem = forwardRef<HTMLDivElement, AnimatedListItemProps>(
  ({ children, className }, ref) => {
    return (
      <motion.div
        ref={ref}
        variants={listItem}
        transition={fastTransition}
        className={className}
      >
        {children}
      </motion.div>
    );
  }
);
AnimatedListItem.displayName = 'AnimatedListItem';

// 导出 motion 和 AnimatePresence
export { motion, AnimatePresence };
