import React from 'react';
import ProductDictionary from '../components/ProductDictionary.jsx';

export default function ProductCategories({ showToast }) {
  return <ProductDictionary kind="category" showToast={showToast} />;
}
